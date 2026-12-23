package com.swytchomobile.nativefilament;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.Iterator;

/**
 * Android demonstration composer. Called only on the existing ModelPack worker thread.
 * Retains the original building scene and buffers. Appends each unique static appliance
 * asset once, instantiates its nodes beneath the selected floor, and appends four
 * distance-ordered pulse meshes along the original source path of each occupied point.
 * The electrical graph describes independent simulated branches, NOT verified mains wiring.
 */
final class RuntimePlacementComposer {
    interface AssetReader { byte[] read(String filename) throws Exception; }

    static final class Result {
        final String modelId, nodesJson, configJson, networkJson;
        final byte[] geometry;
        Result(String modelId, byte[] geometry, JSONObject nodes, JSONObject config, JSONObject network) {
            this.modelId = modelId; this.geometry = geometry;
            this.nodesJson = nodes.toString(); this.configJson = config.toString();
            this.networkJson = network.toString();
        }
    }

    private static final int LIMIT = 50 * 1024 * 1024;
    private static final int MAX_INSTANCES = 12;
    private static final int JSON_CHUNK = 0x4E4F534A, BIN_CHUNK = 0x004E4942;

    static Result compose(String baseId, byte[] baseGeometry, String nodesText, String configText,
                          JSONObject request, AssetReader assets) throws Exception {
        require(request.getInt("schemaVersion") == 1, "Unsupported runtime request");
        require(baseId.equals(request.getString("baseModelId")), "Wrong base ModelPack");
        String modelId = id(request.getString("modelId"));
        require(modelId.startsWith(baseId + "_runtime_"), "Wrong runtime identity");
        JSONObject hashes = request.getJSONObject("hashes");
        checkSha(baseGeometry, hashes.getString("geometry.glb"));
        checkSha(nodesText.getBytes(StandardCharsets.UTF_8), hashes.getString("nodes.json"));
        checkSha(configText.getBytes(StandardCharsets.UTF_8), hashes.getString("config.json"));
        JSONObject config = new JSONObject(configText), nodes = new JSONObject(nodesText);
        require(baseId.equals(config.getString("modelId")) && baseId.equals(nodes.getString("modelId")),
                "Model metadata mismatch");
        require(!config.has("placementPlan") && !config.optJSONObject("electricalMapping").optBoolean("flowEnabled"),
                "Expected geometry-only base");
        JSONArray placements = request.getJSONArray("placements");
        require(placements.length() <= MAX_INSTANCES, "Too many appliance instances");
        JSONArray floors = config.getJSONArray("selectableFloors"),
                points = config.getJSONObject("spatialPlacement").getJSONArray("placementPoints"),
                paths = nodes.getJSONArray("linePaths"), nodeMetadata = nodes.getJSONArray("nodes");
        Glb glb = decode(baseGeometry);
        Builder builder = new Builder(glb);
        JSONObject doc = glb.doc;
        Map<String, SharedAsset> shared = new HashMap<>();
        Set<String> instanceIds = new HashSet<>(), occupied = new HashSet<>(), usedPaths = new HashSet<>();
        JSONArray anchors = new JSONArray(), networkNodes = new JSONArray(), connections = new JSONArray();
        JSONArray installed = new JSONArray();
        int flowMaterial = -1;
        for (int i = 0; i < placements.length(); i++) {
            JSONObject p = placements.getJSONObject(i);
            String instance = id(p.getString("instanceId")), assetId = id(p.getString("applianceId"));
            require(instanceIds.add(instance), "Duplicate instance");
            JSONObject point = find(points, "id", p.getString("candidatePointId"));
            String floorId = point.getString("floorId"), pointId = point.getString("id");
            require(occupied.add(pointId) && "unassigned".equals(point.getString("occupancy"))
                    && point.isNull("electricalConnectionId"), "Point not free");
            JSONObject floor = find(floors, "id", floorId);
            String floorName = floor.getString("groupNodeName");
            require(floorId.equals(p.getString("floorId")) && floorName.equals(p.getString("floorGroupNodeName"))
                    && point.getString("wallNodeName").equals(p.getString("wallNodeName")), "Placement mismatch");
            JSONObject floorNode = find(doc.getJSONArray("nodes"), "name", floorName);
            JSONArray children = floorNode.getJSONArray("children");
            double[] mount = vec(p.getJSONArray("translation"), 3),
                    wall = vec(point.getJSONArray("wallSurfacePosition"), 3),
                    normal = vec(point.getJSONArray("wallNormal"), 3),
                    rotation = vec(p.getJSONArray("rotation"), 4);
            double scale = p.getDouble("scale"), expectedScale = request.getDouble("scale");
            require(Double.isFinite(scale) && scale > 0 && Math.abs(scale - expectedScale) < 1e-10
                    && scale < 1, "Invalid placement scale");
            double gap = dot(sub(mount, wall), normal);
            require(gap >= 0 && gap / scale <= 0.101 &&
                    length(sub(sub(mount, wall), mul(normal, gap))) < 1e-6,
                    "Mount no longer matches wall");
            double angle = Math.atan2(normal[0], normal[2]);
            require(Math.abs(rotation[0]) < 1e-7 && Math.abs(rotation[2]) < 1e-7 &&
                    Math.abs(rotation[1] - Math.sin(angle/2)) < 1e-7 &&
                    Math.abs(rotation[3] - Math.cos(angle/2)) < 1e-7, "Invalid mounting rotation");
            JSONObject definition = find(request.getJSONArray("assets"), "id", assetId);
            String filename = definition.getString("modelPackFile");
            require(filename.equals(assetId + ".modelpack"), "Invalid asset filename");
            SharedAsset asset = shared.get(assetId);
            if (asset == null) {
                byte[] bytes = assets.read(filename);
                checkSha(bytes, definition.getString("geometrySha256"));
                asset = builder.appendAsset(decode(bytes), definition.getString("rootNodeName"));
                shared.put(assetId, asset);
            }
            String rootName = "placed_" + instance;
            JSONArray glbNodes = doc.getJSONArray("nodes");
            int nodeOffset = glbNodes.length();
            for (int j = 0; j < asset.nodes.length(); j++) {
                JSONObject n = copy(asset.nodes.getJSONObject(j));
                boolean root = j == asset.root;
                n.put("name", root ? rootName : rootName + "_" + j);
                if (n.has("children")) offsetIndices(n.getJSONArray("children"), nodeOffset);
                if (n.has("mesh")) n.put("mesh", n.getInt("mesh") + asset.meshOffset);
                if (root) {
                    n.remove("matrix");
                    n.put("translation", arr(mount)).put("rotation", arr(rotation))
                     .put("scale", arr(scale, scale, scale));
                }
                glbNodes.put(n);
                JSONObject meta = new JSONObject().put("nodeName", n.getString("name"))
                        .put("floorId", floorId).put("group", floorId)
                        .put("category", root ? definition.getString("category") : "geometry")
                        .put("assetKey", root ? instance : "").put("selectable", root);
                if (root) meta.put("placementInstanceId", instance);
                nodeMetadata.put(meta);
            }
            children.put(nodeOffset + asset.root);
            // The original CAD path is unverified. Use only its declared vertices, never
            // invent a feeder or connect two nearby paths just because they intersect.
            String pathId = point.getString("sourcePathId");
            require(pathId.equals(p.getString("sourcePathId")) && usedPaths.add(pathId),
                    "Duplicate/mismatched source path");
            JSONObject path = find(paths, "id", pathId);
            require(floorId.equals(path.getString("floorId")) && path.getInt("mode") == 3 &&
                    path.isNull("electricalConnectionId"), "Unsupported line path");
            JSONArray vertices = path.getJSONArray("vertices");
            int endpoint = point.getInt("sourceEndpointIndex");
            require(vertices.length() >= 2 && vertices.length() <= 256 &&
                    (endpoint == 0 || endpoint == vertices.length()-1), "Expected terminal endpoint");
            double[] terminal = vec(point.getJSONArray("position"), 3);
            require(length(sub(terminal, vec(vertices.getJSONArray(endpoint), 3))) < 1e-6,
                    "Source line does not end at selected point");
            double[][] route = new double[vertices.length()+1][];
            for (int j=0; j<vertices.length(); j++)
                route[j] = vec(vertices.getJSONArray(endpoint == 0 ? vertices.length()-1-j : j), 3);
            route[route.length-1] = mount;
            String connectionId = "branch_" + instance;
            if (flowMaterial == -1) flowMaterial = builder.addFlowMaterial();
            // Four disjoint, equal-distance slices, ordered from CAD far endpoint to appliance.
            builder.appendPulses(route, connectionId, children, flowMaterial);
            JSONArray anchorPath = new JSONArray();
            for (int j = 0; j < route.length; j++) {
                String anchorId = connectionId + "_a" + j, name = "swytcho_" + anchorId;
                children.put(glbNodes.length());
                glbNodes.put(new JSONObject().put("name", name).put("translation", arr(route[j])));
                anchors.put(new JSONObject().put("id", anchorId).put("gltfNodeName", name)
                        .put("position", arr(route[j])));
                anchorPath.put(anchorId);
            }
            String supply = "supply_" + instance, load = "load_" + instance;
            networkNodes.put(new JSONObject().put("id", supply).put("kind", "supply")
                    .put("floorId", floorId).put("anchor", anchorPath.getString(0)));
            networkNodes.put(new JSONObject().put("id", load).put("kind", "load")
                    .put("floorId", floorId).put("anchor", anchorPath.getString(anchorPath.length()-1)));
            connections.put(new JSONObject().put("id", connectionId).put("from", supply)
                    .put("to", load).put("anchorPath", anchorPath).put("switchId", instance));
            point.put("occupancy", "assigned_visual_preview").put("placementInstanceId", instance);
            installed.put(copy(p).put("applianceRootNodeName", rootName)
                    .put("simulatedBranchId", connectionId));
        }
        JSONObject network = new JSONObject().put("schemaVersion", 1).put("modelId", modelId)
                .put("anchors", anchors).put("nodes", networkNodes).put("connections", connections)
                .put("simulationPresets", new JSONArray())
                .put("renderStyle", new JSONObject().put("energizedColor", "#35EFAC")
                        .put("pulseSpeedSceneUnitsPerSecond", 1.5))
                .put("topologyStatus", "independent_unverified_demo_branches");
        config.put("modelId", modelId).put("runtimePlacement", true)
                .put("placementPlan", new JSONObject().put("placements", installed)
                        .put("scaleStatus", "visual_demo_unverified"));
        nodes.put("modelId", modelId);
        return new Result(modelId, builder.finish(), nodes, config, network);
    }

    private static class Glb {
        final JSONObject doc; final byte[] bin;
        Glb(JSONObject doc, byte[] bin) { this.doc=doc; this.bin=bin; }
    }
    private static Glb decode(byte[] bytes) throws Exception {
        require(bytes.length >= 28 && bytes.length <= LIMIT, "Invalid GLB length");
        ByteBuffer b = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        require(b.getInt()==0x46546C67 && b.getInt()==2 && b.getInt()==bytes.length, "Invalid GLB header");
        int n=b.getInt();
        require(n>0 && n%4==0 && n<=b.remaining()-12 && b.getInt()==JSON_CHUNK, "Invalid JSON chunk");
        byte[] json = new byte[n]; b.get(json);
        JSONObject doc = new JSONObject(new String(json, StandardCharsets.UTF_8));
        int size=b.getInt();
        require(size>=0 && size%4==0 && b.getInt()==BIN_CHUNK && size==b.remaining(), "Invalid BIN chunk");
        JSONArray buffers=doc.getJSONArray("buffers");
        int declared=buffers.getJSONObject(0).getInt("byteLength");
        require(buffers.length()==1 && !buffers.getJSONObject(0).has("uri") &&
                declared>=0 && declared<=size && size-declared<4, "Only embedded GLB supported");
        byte[] data=new byte[size]; b.get(data);
        return new Glb(doc,data);
    }
    private static class SharedAsset {
        final JSONArray nodes; final int root, meshOffset;
        SharedAsset(JSONArray nodes,int root,int meshOffset){this.nodes=nodes;this.root=root;this.meshOffset=meshOffset;}
    }
    private static class Builder {
        final JSONObject doc;
        final ByteArrayOutputStream bin = new ByteArrayOutputStream();
        Builder(Glb base) {doc=base.doc;putBytes(base.bin);}
        void putBytes(byte[] b){require(bin.size()+ (long)b.length<=LIMIT,"GLB exceeds size limit");bin.write(b,0,b.length);}
        SharedAsset appendAsset(Glb asset,String rootName) throws Exception {
            JSONObject a=asset.doc;
            for(String field:new String[]{"images","textures","skins","animations","cameras"})
                require(a.optJSONArray(field)==null || a.getJSONArray(field).length()==0, "Unsupported appliance "+field);
            JSONArray bufferViews=doc.getJSONArray("bufferViews"), accessors=doc.getJSONArray("accessors"),
                    meshes=doc.getJSONArray("meshes"),materials=doc.getJSONArray("materials");
            int viewOffset=bufferViews.length(),accessorOffset=accessors.length(),meshOffset=meshes.length(),
                    materialOffset=materials.length(),byteOffset=bin.size();
            putBytes(asset.bin);
            JSONArray views=a.getJSONArray("bufferViews");
            for(int i=0;i<views.length();i++){
                JSONObject v=copy(views.getJSONObject(i));require(v.getInt("buffer")==0&&!v.has("extensions"),"Unsupported buffer view");
                v.put("byteOffset",v.optInt("byteOffset",0)+byteOffset);bufferViews.put(v);
            }
            JSONArray srcAccessors=a.getJSONArray("accessors");
            for(int i=0;i<srcAccessors.length();i++){
                JSONObject v=copy(srcAccessors.getJSONObject(i));require(!v.has("sparse")&&!v.has("extensions"),"Unsupported accessor");
                v.put("bufferView",v.getInt("bufferView")+viewOffset);accessors.put(v);
            }
            JSONArray mats=a.getJSONArray("materials");
            for(int i=0;i<mats.length();i++){
                require(!mats.getJSONObject(i).toString().contains("Texture\""),"Unsupported appliance texture");materials.put(mats.getJSONObject(i));
            }
            JSONArray srcMeshes=a.getJSONArray("meshes");
            for(int i=0;i<srcMeshes.length();i++){
                JSONObject mesh=copy(srcMeshes.getJSONObject(i));require(!mesh.has("weights")&&!mesh.has("extensions"),"Unsupported mesh");
                JSONArray ps=mesh.getJSONArray("primitives");
                for(int j=0;j<ps.length();j++){
                    JSONObject p=ps.getJSONObject(j);require(!p.has("targets")&&!p.has("extensions"),"Unsupported primitive");
                    JSONObject attrs=p.getJSONObject("attributes");
                    for(Iterator<String> k=attrs.keys();k.hasNext();){String key=k.next();attrs.put(key,attrs.getInt(key)+accessorOffset);}
                    if(p.has("indices"))p.put("indices",p.getInt("indices")+accessorOffset);
                    if(p.has("material"))p.put("material",p.getInt("material")+materialOffset);
                }
                meshes.put(mesh);
            }
            mergeExtensions("extensionsUsed",a.optJSONArray("extensionsUsed"));
            mergeExtensions("extensionsRequired",a.optJSONArray("extensionsRequired"));
            JSONArray srcNodes=a.getJSONArray("nodes"),scenes=a.getJSONArray("scenes");
            require(scenes.length()==1,"Expected one appliance scene");
            JSONArray roots=scenes.getJSONObject(a.optInt("scene",0)).getJSONArray("nodes");
            require(roots.length()==1,"Expected one appliance root");
            int root=roots.getInt(0);require(rootName.equals(srcNodes.getJSONObject(root).getString("name")),"Incorrect appliance mount root");
            for(int i=0;i<srcNodes.length();i++){
                JSONObject n=srcNodes.getJSONObject(i);require(!n.has("skin")&&!n.has("camera")&&!n.has("extensions"),"Unsupported appliance node");
            }
            return new SharedAsset(srcNodes,root,meshOffset);
        }
        void mergeExtensions(String key,JSONArray source) throws Exception {
            if(source==null||source.length()==0)return;
            JSONArray dst=doc.optJSONArray(key);if(dst==null){dst=new JSONArray();doc.put(key,dst);}
            Set<String> seen=new HashSet<>();for(int i=0;i<dst.length();i++)seen.add(dst.getString(i));
            for(int i=0;i<source.length();i++)if(seen.add(source.getString(i)))dst.put(source.getString(i));
        }
        int addFlowMaterial() throws Exception {
            mergeExtensions("extensionsUsed",new JSONArray().put("KHR_materials_unlit"));
            JSONArray mats=doc.getJSONArray("materials");int i=mats.length();
            mats.put(new JSONObject().put("name","SWYTCHO_RuntimePulse").put("doubleSided",true)
                    .put("pbrMetallicRoughness",new JSONObject().put("baseColorFactor",arr(0.04,1.0,0.46,1.0))
                            .put("metallicFactor",0).put("roughnessFactor",1))
                    .put("extensions",new JSONObject().put("KHR_materials_unlit",new JSONObject())));
            return i;
        }
        void appendPulses(double[][] route,String id,JSONArray children,int material) throws Exception {
            double[] distances=new double[route.length];
            for(int j=1;j<route.length;j++)distances[j]=distances[j-1]+length(sub(route[j],route[j-1]));
            double total=distances[distances.length-1];require(total>1e-6 && total<5,"Invalid branch length");
            // Visual radius only; not conductor thickness. Original dark line is unchanged.
            for(int phase=0;phase<4;phase++){
                double start=total*phase/4, end=total*(phase+1)/4;
                ByteArrayOutputStream positions=new ByteArrayOutputStream();
                double[] min={Double.POSITIVE_INFINITY,Double.POSITIVE_INFINITY,Double.POSITIVE_INFINITY},
                         max={Double.NEGATIVE_INFINITY,Double.NEGATIVE_INFINITY,Double.NEGATIVE_INFINITY};
                for(int j=1;j<route.length;j++){
                    double segment=distances[j]-distances[j-1],lo=Math.max(start,distances[j-1]),hi=Math.min(end,distances[j]);
                    if(segment<=1e-9||hi-lo<=1e-9)continue;
                    double[] a=lerp(route[j-1],route[j],(lo-distances[j-1])/segment),
                             b=lerp(route[j-1],route[j],(hi-distances[j-1])/segment);
                    prism(a,b,0.0007,positions,min,max);
                }
                byte[] bytes=positions.toByteArray();require(bytes.length>0,"Empty pulse");
                addMesh("swytcho_wire__"+id+"__phase_"+phase,children,material,bytes,min,max);
            }
        }
        void addMesh(String name,JSONArray children,int material,byte[] positions,double[] min,double[] max) throws Exception {
            JSONArray views=doc.getJSONArray("bufferViews"),accessors=doc.getJSONArray("accessors"),
                      meshes=doc.getJSONArray("meshes"),nodes=doc.getJSONArray("nodes");
            int off=bin.size(),v=views.length(),a=accessors.length(),m=meshes.length();
            putBytes(positions);
            views.put(new JSONObject().put("buffer",0).put("byteOffset",off).put("byteLength",positions.length).put("target",34962));
            accessors.put(new JSONObject().put("bufferView",v).put("componentType",5126).put("count",positions.length/12)
                    .put("type","VEC3").put("min",arr(min)).put("max",arr(max)));
            meshes.put(new JSONObject().put("primitives",new JSONArray().put(new JSONObject()
                    .put("attributes",new JSONObject().put("POSITION",a)).put("material",material).put("mode",4))));
            children.put(nodes.length());nodes.put(new JSONObject().put("name",name).put("mesh",m));
        }
        byte[] finish() throws Exception {
            byte[] data=bin.toByteArray();
            doc.getJSONArray("buffers").getJSONObject(0).put("byteLength",data.length);
            byte[] json=doc.toString().getBytes(StandardCharsets.UTF_8);
            int padded=(json.length+3)&~3;int total=28+padded+data.length;
            require(total<=LIMIT,"Composed GLB exceeds size limit");
            ByteBuffer b=ByteBuffer.allocate(total).order(ByteOrder.LITTLE_ENDIAN);
            b.putInt(0x46546C67).putInt(2).putInt(total).putInt(padded).putInt(JSON_CHUNK).put(json);
            while(b.position()<20+padded)b.put((byte)32);
            b.putInt(data.length).putInt(BIN_CHUNK).put(data);return b.array();
        }
    }
    private static void prism(double[] a,double[] b,double r,ByteArrayOutputStream out,double[] min,double[] max){
        double[] d=unit(sub(b,a)),u=mul(unit(cross(d,Math.abs(d[1])<0.9?new double[]{0,1,0}:new double[]{1,0,0})),r),
                 v=mul(unit(cross(d,u)),r);
        double[][] p={add(a,add(u,v)),add(a,sub(u,v)),sub(a,add(u,v)),add(a,sub(v,u)),
                      add(b,add(u,v)),add(b,sub(u,v)),sub(b,add(u,v)),add(b,sub(v,u))};
        int[] faces={0,1,2,0,2,3,4,6,5,4,7,6,0,4,5,0,5,1,1,5,6,1,6,2,2,6,7,2,7,3,3,7,4,3,4,0};
        for(int index:faces)for(int axis=0;axis<3;axis++){
            float val=(float)p[index][axis];min[axis]=Math.min(min[axis],val);max[axis]=Math.max(max[axis],val);
            int bits=Float.floatToRawIntBits(val);for(int j=0;j<4;j++)out.write(bits>>>(j*8)&255);
        }
    }
    private static JSONObject find(JSONArray items,String key,String value) throws Exception {
        for(int i=0;i<items.length();i++){JSONObject o=items.getJSONObject(i);if(value.equals(o.optString(key)))return o;}
        throw new IllegalArgumentException("Unknown "+key+": "+value);
    }
    private static JSONObject copy(JSONObject o) throws Exception {return new JSONObject(o.toString());}
    private static JSONArray arr(double... a) throws Exception {JSONArray r=new JSONArray();for(double x:a)r.put(x);return r;}
    private static double[] vec(JSONArray a,int size) throws Exception {
        require(a.length()==size,"Invalid vector length");double[] out=new double[size];
        for(int i=0;i<size;i++){out[i]=a.getDouble(i);require(Double.isFinite(out[i]),"Invalid coordinate");}return out;
    }
    private static void offsetIndices(JSONArray a,int offset) throws Exception {for(int i=0;i<a.length();i++)a.put(i,a.getInt(i)+offset);}
    private static String id(String s){require(s.matches("[a-z0-9_]{1,96}"),"Invalid identifier");return s;}
    private static void checkSha(byte[] bytes,String expected) throws Exception {
        require(expected.matches("[0-9a-f]{64}"),"Invalid checksum");
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(bytes);
        StringBuilder sb=new StringBuilder();for(byte b:digest)sb.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
        require(expected.equals(sb.toString()),"ModelPack content changed; rebuild placement context");
    }
    private static void require(boolean ok,String reason){if(!ok)throw new IllegalArgumentException(reason);}
    private static double[] add(double[] a,double[] b){return new double[]{a[0]+b[0],a[1]+b[1],a[2]+b[2]};}
    private static double[] sub(double[] a,double[] b){return new double[]{a[0]-b[0],a[1]-b[1],a[2]-b[2]};}
    private static double[] mul(double[] a,double s){return new double[]{a[0]*s,a[1]*s,a[2]*s};}
    private static double dot(double[] a,double[] b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
    private static double length(double[] a){return Math.sqrt(dot(a,a));}
    private static double[] unit(double[] a){return mul(a,1/length(a));}
    private static double[] cross(double[] a,double[] b){return new double[]{a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]};}
    private static double[] lerp(double[] a,double[] b,double t){return add(a,mul(sub(b,a),t));}
}
