#import "SWYTCHONativeHouseComponentView.h"

#import <MetalKit/MetalKit.h>
#import <CoreFoundation/CoreFoundation.h>
#import <TargetConditionals.h>
#import <QuartzCore/QuartzCore.h>
#if TARGET_OS_SIMULATOR
#import <QuartzCore/CAEAGLLayer.h>
#import <QuartzCore/CADisplayLink.h>
#endif

#import <react/renderer/components/SwytchoNativeHouseSpec/ComponentDescriptors.h>
#import <react/renderer/components/SwytchoNativeHouseSpec/Props.h>
#import <react/renderer/components/SwytchoNativeHouseSpec/EventEmitters.h>
#import <react/renderer/components/SwytchoNativeHouseSpec/RCTComponentViewHelpers.h>

#include <filament/Engine.h>
#include <filament/Renderer.h>
#include <filament/SwapChain.h>
#include <filament/View.h>
#include <filament/Scene.h>
#include <filament/Camera.h>
#include <filament/Viewport.h>
#include <filament/TransformManager.h>
#include <filament/RenderableManager.h>
#include <filament/Box.h>

#include <utils/Entity.h>
#include <utils/EntityManager.h>
#include <utils/NameComponentManager.h>

#include <memory>
#include <string>
#include <algorithm>
#include <cstdint>
#include <map>
#include <array>
#include <set>
#include <vector>
#include <utility>

#include <filament/LightManager.h>

#include <gltfio/AssetLoader.h>
#include <gltfio/FilamentAsset.h>
#include <gltfio/MaterialProvider.h>
#include <gltfio/ResourceLoader.h>
#include <gltfio/TextureProvider.h>
#include <gltfio/materials/uberarchive.h>

#include <limits>
#include <cmath>

using namespace facebook::react;

// Temporary iOS diagnostic gate. 0 = React Native only, 1 = Filament
// initialization without frames, 2 = empty scene, 3 = ModelPack rendering.
// Default to full ModelPack rendering. A launch argument can select a lower
// stage without recompiling (when the simulator provider supports arguments).
static constexpr int kSWYTCHODiagnosticStage = 3;
static constexpr unsigned int kSWYTCHOWarmupFrames = 12;
// V18: front-facing, bounded overview sweep; never animate floor inspection.
static constexpr double kSWYTCHOOverviewYawLimit = 0.7853981633974483; // 45 degrees
static constexpr double kSWYTCHOOverviewPitchLimit = 0.4363323129985824; // 25 degrees
static constexpr double kSWYTCHOOverviewPeriod = 24.0;
static constexpr double kSWYTCHOOverviewIdleDelay = 2.0;

// Floor ordinals match config.json selectableFloors array indices (Android).
// Store entity handles, never transient TransformManager instances across frames.
struct SWYTCHOFloorBinding {
  std::string id;
  std::string label;
  utils::Entity root;
  std::vector<utils::Entity> meshes;
  filament::Box worldBounds;
  bool hasBounds = false;
};

// Logical metadata identity, shared by every renderable under its GLB root.
struct SWYTCHOObjectBinding {
  std::string assetKey;
  std::string nodeName;
  std::string category;
  bool overviewEquipment = false;
  bool fallbackKey = false;
};

// Phase 4: borrow existing GLB renderables. AssetLoader owns all resources.
static constexpr double kSWYTCHOMaxPhaseStepsPerSecond = 24.0;
static constexpr double kSWYTCHOMaxAnimationDelta = 0.05;
struct SWYTCHOCableBinding {
  std::vector<utils::Entity> base;
  std::array<std::vector<utils::Entity>, 4> phases;
  double pulseSpeed = 0.0;
  double phaseProgress = 0.0;
  int phase() const { return static_cast<int>(phaseProgress); }
  bool advance(double dt) {
    const int previous = phase();
    phaseProgress = std::fmod(phaseProgress + dt * std::min(pulseSpeed * 4.0,
        kSWYTCHOMaxPhaseStepsPerSecond), 4.0);
    return previous != phase();
  }
  bool complete() const {
    return std::all_of(phases.begin(), phases.end(), [](const auto &p) { return !p.empty(); });
  }
};

struct SWYTCHOCameraPose {
  double x = 0, y = 0, z = 0;
  double distance = 0, yaw = 0, pitch = 0, zoom = 1;
};

static NSDictionary *SWYTCHOReadMetadata(id path) {
  if (![path isKindOfClass:[NSString class]] || [path length] == 0) return nil;
  NSData *data = [NSData dataWithContentsOfFile:(NSString *)path options:NSDataReadingMappedIfSafe error:nullptr];
  if (!data || data.length == 0 || data.length > 4 * 1024 * 1024) return nil;
  id result = [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr];
  return [result isKindOfClass:[NSDictionary class]] ? result : nil;
}

static NSString *SWYTCHOString(id value) {
  return [value isKindOfClass:[NSString class]] ? value : @"";
}

static bool SWYTCHOFiniteBounds(const filament::Box &box) {
  return std::isfinite(box.center.x) && std::isfinite(box.center.y) &&
      std::isfinite(box.center.z) && std::isfinite(box.halfExtent.x) &&
      std::isfinite(box.halfExtent.y) && std::isfinite(box.halfExtent.z) &&
      box.halfExtent.x >= 0 && box.halfExtent.y >= 0 && box.halfExtent.z >= 0 &&
      !box.isEmpty();
}


#if TARGET_OS_SIMULATOR
// Diagnostic only: replace materials in an in-memory copy of a GLB with
// opaque, texture-free unlit colors. Keep geometry, nodes, accessors and
// binary chunks intact. Never rewrite the downloaded ModelPack.
static NSData *SWYTCHOSimulatorUnlitGLB(NSData *source) {
  if (source.length < 20 || source.length > UINT32_MAX) return nil;
  const uint8_t *bytes = static_cast<const uint8_t *>(source.bytes);
  auto read32 = [](const uint8_t *p) -> uint32_t {
    return uint32_t(p[0]) | (uint32_t(p[1]) << 8) |
        (uint32_t(p[2]) << 16) | (uint32_t(p[3]) << 24);
  };
  if (read32(bytes) != 0x46546C67 || read32(bytes + 4) != 2 ||
      read32(bytes + 8) != source.length ||
      read32(bytes + 16) != 0x4E4F534A) return nil;
  const NSUInteger jsonLength = read32(bytes + 12);
  if (jsonLength % 4 || jsonLength > source.length - 20) return nil;
  const NSUInteger tailOffset = 20 + jsonLength;
  NSData *jsonData = [source subdataWithRange:NSMakeRange(20, jsonLength)];
  NSError *error = nil;
  id parsed = [NSJSONSerialization JSONObjectWithData:jsonData
      options:NSJSONReadingMutableContainers error:&error];
  if (![parsed isKindOfClass:[NSMutableDictionary class]]) return nil;
  NSMutableDictionary *root = parsed;
  NSArray *original = root[@"materials"] ?: @[];
  if (![original isKindOfClass:[NSArray class]]) return nil;
  NSMutableArray *materials = [NSMutableArray array];
  for (id value in original) {
    if (![value isKindOfClass:[NSDictionary class]]) return nil;
    NSDictionary *material = value;
    NSDictionary *pbr = material[@"pbrMetallicRoughness"];
    NSArray *factor = [pbr isKindOfClass:[NSDictionary class]]
        ? pbr[@"baseColorFactor"] : nil;
    if (![factor isKindOfClass:[NSArray class]] || factor.count != 4)
      factor = @[@0.8, @0.8, @0.8, @1.0];
    [materials addObject:@{
      @"pbrMetallicRoughness": @{@"baseColorFactor": factor},
      @"extensions": @{@"KHR_materials_unlit": @{}},
      @"alphaMode": @"OPAQUE",
      @"doubleSided": material[@"doubleSided"] ?: @NO
    }];
  }
  // Primitives without an explicit material normally get a lit default.
  NSUInteger defaultIndex = materials.count;
  BOOL usedDefault = NO;
  NSArray *meshes = root[@"meshes"];
  if (![meshes isKindOfClass:[NSArray class]]) return nil;
  for (id mesh in meshes) {
    if (![mesh isKindOfClass:[NSDictionary class]]) return nil;
    NSArray *primitives = mesh[@"primitives"];
    if (![primitives isKindOfClass:[NSArray class]]) return nil;
    for (id value in primitives) {
      if (![value isKindOfClass:[NSMutableDictionary class]]) return nil;
      NSMutableDictionary *primitive = value;
      if (!primitive[@"material"]) {
        primitive[@"material"] = @(defaultIndex);
        usedDefault = YES;
      }
    }
  }
  if (usedDefault) [materials addObject:@{
    @"pbrMetallicRoughness": @{@"baseColorFactor": @[@0.8,@0.8,@0.8,@1.0]},
    @"extensions": @{@"KHR_materials_unlit": @{}},
    @"alphaMode": @"OPAQUE"
  }];
  root[@"materials"] = materials;
  // Keep unrelated declared extensions (e.g. geometry compression).
  for (NSString *key in @[@"extensionsUsed", @"extensionsRequired"]) {
    NSArray *entries = root[key] ?: @[];
    if (![entries isKindOfClass:[NSArray class]]) return nil;
    NSMutableArray *filtered = [NSMutableArray array];
    for (id entry in entries) {
      if (![entry isKindOfClass:[NSString class]]) return nil;
      if ([entry hasPrefix:@"KHR_materials_"] &&
          ![entry isEqualToString:@"KHR_materials_unlit"]) continue;
      [filtered addObject:entry];
    }
    if ([key isEqualToString:@"extensionsUsed"] &&
        ![filtered containsObject:@"KHR_materials_unlit"])
      [filtered addObject:@"KHR_materials_unlit"];
    if (filtered.count) root[key] = filtered;
    else [root removeObjectForKey:key];
  }
  NSData *encoded = [NSJSONSerialization dataWithJSONObject:root
      options:0 error:&error];
  if (!encoded) return nil;
  const NSUInteger padded = (encoded.length + 3) & ~NSUInteger(3);
  const NSUInteger tailLength = source.length - tailOffset;
  if (uint64_t(20) + padded + tailLength > UINT32_MAX) return nil;
  auto append32 = [](NSMutableData *out, uint32_t v) {
    const uint8_t b[] = {uint8_t(v), uint8_t(v >> 8),
        uint8_t(v >> 16), uint8_t(v >> 24)};
    [out appendBytes:b length:4];
  };
  NSMutableData *out = [NSMutableData data];
  append32(out, 0x46546C67);
  append32(out, 2);
  append32(out, static_cast<uint32_t>(20 + padded + tailLength));
  append32(out, static_cast<uint32_t>(padded));
  append32(out, 0x4E4F534A);
  [out appendData:encoded];
  const char padding[] = "   ";
  [out appendBytes:padding length:padded - encoded.length];
  [out appendBytes:bytes + tailOffset length:tailLength];
  NSLog(@"SWYTCHO_DIAG: simulator unlit GLB materials=%lu",
        (unsigned long)materials.count);
  return out;
}
#endif

// Narrow Objective-C interface to the Swift @objc bridge.
// Avoid importing the app-wide generated -Swift.h here: it also exposes
// SceneDelegate, whose React Native Swift superclass is not in this TU.
@interface SWYTCHOModelPackBridge : NSObject
+ (void)loadModelPackWithPath:(NSString *)path
                   completion:(void (^)(NSDictionary * _Nullable info,
                                        NSError * _Nullable error))completion;
@end

#if TARGET_OS_SIMULATOR
// Filament owns the ES context, framebuffer and presentation.
@interface SWYTCHOSimulatorGLSurface : UIView
@end

@implementation SWYTCHOSimulatorGLSurface
+ (Class)layerClass {
  return [CAEAGLLayer class];
}
@end

// CADisplayLink retains its target. The block captures the component weakly.
@interface SWYTCHOSimulatorFrameTarget : NSObject
@property (nonatomic, copy) void (^tick)(void);
- (void)onFrame:(CADisplayLink *)link;
@end

@implementation SWYTCHOSimulatorFrameTarget
- (void)onFrame:(CADisplayLink *)link {
  if (self.tick) self.tick();
}
@end
#endif

@interface SWYTCHONativeHouseComponentView ()
    <RCTSWYTCHONativeHouseViewProtocol, MTKViewDelegate, UIGestureRecognizerDelegate>
- (void)updateRenderingState;
- (void)handleApplicationActivity:(NSNotification *)notification;
- (void)resetPerformanceWindow;
- (void)recordFrameSubmission:(bool)accepted cpuSeconds:(double)seconds;
- (UIView *)renderSurface;
- (CGSize)renderDrawableSize;
- (void)updateViewportForSize:(CGSize)size;
- (void)drawFrame;
- (void)loadSelectedModelPack;
- (void)emitLoadedModelPack;
- (void)applyModelCamera;
- (void)resetModelOrbit;
- (void)pauseOverviewOrbit;
- (void)advanceOverviewOrbit;
- (void)installModelGestures:(UIView *)surface;
- (void)handleModelPan:(UIPanGestureRecognizer *)gesture;
- (void)handleModelPinch:(UIPinchGestureRecognizer *)gesture;
- (void)handleModelTap:(UITapGestureRecognizer *)gesture;
- (void)handlePickedEntity:(utils::Entity)entity requestVersion:(uint64_t)version
                pickEpoch:(uint64_t)epoch;
- (void)bindFloorMetadata;
- (void)bindElectricalCables;
- (void)updateElectricalFlow;
- (void)applyCableVisibility;
- (void)resetElectricalBindings;
- (BOOL)applySelectedFloor:(int32_t)floor;
- (void)emitFloorSelected:(int32_t)floor;
- (void)advanceFloorCamera;
- (void)resetFloorBindings;
- (void)createFloorSelector;
- (void)handleFloorButton:(UIButton *)button;
- (void)updateFloorSelector;
@end

@implementation SWYTCHONativeHouseComponentView {
  MTKView *_metalView;
#if TARGET_OS_SIMULATOR
  SWYTCHOSimulatorGLSurface *_glView;
  CADisplayLink *_glDisplayLink;
  BOOL _useOpenGL;
#endif
  UILabel *_statusLabel;
  UIPanGestureRecognizer *_orbitGesture;
  UIPinchGestureRecognizer *_zoomGesture;
  UITapGestureRecognizer *_pickGesture;
  UIScrollView *_floorSelector;
  std::unique_ptr<utils::NameComponentManager> _nodeNames;
  double _orbitYaw;
  double _orbitPitch;
  double _zoomFactor;
  int32_t _cameraResetKey;
  CFTimeInterval _overviewOrbitLastFrame;
  CFTimeInterval _overviewOrbitResumeAfter;
  double _overviewOrbitPhase;

  filament::Engine *_engine;
  filament::SwapChain *_swapChain;
  filament::Renderer *_renderer;
  filament::View *_filamentView;
  filament::Scene *_scene;
  filament::Camera *_camera;
  utils::Entity _cameraEntity;
  uint64_t _modelRequestVersion;
  double _cameraNear;
  double _cameraFar;
  uint32_t _viewportWidth;
  uint32_t _viewportHeight;
  double _projectionNear;
  double _projectionFar;
  BOOL _applicationActive;
  CFTimeInterval _performanceWindowStart;
  unsigned int _performanceAttempts;
  unsigned int _performanceAccepted;
  double _performanceCpuSeconds;
  double _performanceMaxCpuSeconds;
  NSDictionary *_loadedModelPackInfo;

  filament::gltfio::MaterialProvider *_materialProvider;
  filament::gltfio::AssetLoader *_assetLoader;
  filament::gltfio::ResourceLoader *_resourceLoader;
  filament::gltfio::TextureProvider *_textureDecoder;
  filament::gltfio::FilamentAsset *_currentAsset;

  utils::Entity _sunEntity;
  bool _hasSun;
  bool _modelLoading;
  bool _modelInScene;
  bool _firstFrameAttemptLogged;
  bool _firstFrameSubmitted;
  int _diagnosticStage;
  unsigned int _submittedWarmupFrames;
  bool _modelEventPending;
  bool _firstModelFrameSubmitted;
  double _modelCenterX;
  double _modelCenterY;
  double _modelCenterZ;
  double _modelCameraDistance;


  std::string _modelPath;
  std::string _cameraMode;
  std::string _flowStateJson;
  std::string _cableModelId;
  std::map<std::string, SWYTCHOCableBinding> _cableTracks;
  std::set<utils::Entity> _wireMeshes;
  std::set<utils::Entity> _phaseMeshes;
  std::set<std::string> _energizedCables;
  CFTimeInterval _lastCableFrame;
  bool _loggedCableAnimation;
  int32_t _selectedFloor; // last requested React Native prop
  int32_t _openFloor;
  uint64_t _pickEpoch;
  std::map<int32_t, SWYTCHOFloorBinding> _floors;
  std::map<utils::Entity, int32_t> _meshFloor;
  std::set<utils::Entity> _equipmentMeshes;
  std::map<utils::Entity, SWYTCHOObjectBinding> _objectRoots;
  std::map<utils::Entity, utils::Entity> _meshObjectRoot;
  std::map<utils::Entity, utils::Entity> _meshOverviewRoot;
  std::vector<utils::Entity> _hiddenFloorMeshes;
  SWYTCHOCameraPose _overviewPose;
  SWYTCHOCameraPose _floorCameraFrom;
  SWYTCHOCameraPose _floorCameraTo;
  CFTimeInterval _floorCameraStart;
  bool _floorCameraAnimating;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      SWYTCHONativeHouseComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if ((self = [super initWithFrame:frame])) {
    _props = std::make_shared<const SWYTCHONativeHouseProps>();
    _selectedFloor = -1;
    _openFloor = -1;
    _pickEpoch = 0;
    _floorCameraAnimating = false;
    _modelRequestVersion = 0;
    _cameraNear = 0.1;
    _cameraFar = 500.0;
    _engine = nullptr;
    _swapChain = nullptr;
    _renderer = nullptr;
    _filamentView = nullptr;
    _scene = nullptr;
    _camera = nullptr;
    _materialProvider = nullptr;
    _assetLoader = nullptr;
    _resourceLoader = nullptr;
    _textureDecoder = nullptr;
    _currentAsset = nullptr;
    _hasSun = false;
    _modelLoading = false;
    _modelInScene = false;
    _firstFrameAttemptLogged = false;
    _firstFrameSubmitted = false;

    _diagnosticStage = kSWYTCHODiagnosticStage;
    NSNumber *stageOverride = [[NSUserDefaults standardUserDefaults]
        objectForKey:@"SWYTCHODiagnosticStage"];
    if ([stageOverride respondsToSelector:@selector(integerValue)]) {
      const NSInteger stage = [stageOverride integerValue];
      if (stage >= 0 && stage <= 3) {
        _diagnosticStage = static_cast<int>(stage);
      }
    }
    _submittedWarmupFrames = 0;
    _modelEventPending = false;
    _firstModelFrameSubmitted = false;
    _modelCameraDistance = 0.0;
    NSLog(@"SWYTCHO_DIAG: stage=%d", _diagnosticStage);

    self.backgroundColor =
        [UIColor colorWithRed:0.04 green:0.07 blue:0.10 alpha:1.0];

    filament::Engine::Backend backend = filament::Engine::Backend::METAL;
#if TARGET_OS_SIMULATOR
    // Simulator only. Pass -SWYTCHOSimulatorUseMetal YES to compare
    // against the existing Metal path in the same build.
    _useOpenGL = ![[NSUserDefaults standardUserDefaults]
        boolForKey:@"SWYTCHOSimulatorUseMetal"];
    if (_diagnosticStage >= 1 && _useOpenGL) {
      backend = filament::Engine::Backend::OPENGL;
      _glView = [[SWYTCHOSimulatorGLSurface alloc] initWithFrame:self.bounds];
      _glView.autoresizingMask =
          UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
      _glView.opaque = YES;
      _glView.contentScaleFactor = 1.0;
      _glView.layer.contentsScale = 1.0;
      _glView.layer.opaque = YES;
      [self addSubview:_glView];
      NSLog(@"SWYTCHO_DIAG: backend=OpenGL ES (simulator)");
    }
#endif

    if (_diagnosticStage >= 1 && ![self renderSurface]) {
      id<MTLDevice> device = MTLCreateSystemDefaultDevice();
      if (device) {
        backend = filament::Engine::Backend::METAL;
        _metalView = [[MTKView alloc] initWithFrame:self.bounds device:device];
        _metalView.autoresizingMask =
            UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
        _metalView.colorPixelFormat = MTLPixelFormatBGRA8Unorm;
        _metalView.depthStencilPixelFormat = MTLPixelFormatDepth32Float;
        _metalView.framebufferOnly = YES;
        _metalView.preferredFramesPerSecond = 30;
#if TARGET_OS_SIMULATOR
        _metalView.depthStencilPixelFormat = MTLPixelFormatInvalid;
        _metalView.autoResizeDrawable = NO;
        _metalView.preferredFramesPerSecond = 15;
#endif
        _metalView.paused = YES;
        _metalView.enableSetNeedsDisplay = NO;
        [self addSubview:_metalView];
        NSLog(@"SWYTCHO_DIAG: backend=Metal");
      }
    }

    UIView *surface = [self renderSurface];
    if (surface) {
      _engine = filament::Engine::create(backend);

      if (_engine) {
        _swapChain = _engine->createSwapChain(
            (__bridge void *)surface.layer);

        _renderer = _engine->createRenderer();
        _filamentView = _engine->createView();
        _scene = _engine->createScene();

        _cameraEntity = utils::EntityManager::get().create();
        _camera = _engine->createCamera(_cameraEntity);

        if (!_swapChain || !_renderer || !_filamentView || !_scene || !_camera) {
          NSLog(@"SWYTCHO_FILAMENT: Native renderer setup incomplete");
        } else {

          _filamentView->setScene(_scene);
          _filamentView->setCamera(_camera);
#if TARGET_OS_SIMULATOR
          _filamentView->setPostProcessingEnabled(false);
          _filamentView->setShadowingEnabled(false);
          _filamentView->setAntiAliasing(filament::View::AntiAliasing::NONE);
          NSLog(@"SWYTCHO_DIAG: simulator compatibility enabled (15 FPS, 1x drawable, no post-processing/shadows/AA)");
#endif

          // Create a reusable glTF material provider.
          _materialProvider = filament::gltfio::createUbershaderProvider(
              _engine,
              UBERARCHIVE_DEFAULT_DATA,
              UBERARCHIVE_DEFAULT_SIZE
          );

          if (_materialProvider) {
            _nodeNames = std::make_unique<utils::NameComponentManager>(
                utils::EntityManager::get());
            _assetLoader = filament::gltfio::AssetLoader::create({
                _engine,
                _materialProvider,
                _nodeNames.get()
            });

            _resourceLoader = new filament::gltfio::ResourceLoader({
                _engine,
                nullptr,
                true
            });

            _textureDecoder = filament::gltfio::createStbProvider(_engine);

            if (_textureDecoder) {
              _resourceLoader->addTextureProvider(
                  "image/png", _textureDecoder);
              _resourceLoader->addTextureProvider(
                  "image/jpeg", _textureDecoder);
            }
          }

          // A basic light so loaded building materials are visible.
          _sunEntity = utils::EntityManager::get().create();

          filament::LightManager::Builder(
              filament::LightManager::Type::DIRECTIONAL)
              .direction({-0.5f, -1.0f, -0.5f})
              .intensity(75000.0f)
              .build(*_engine, _sunEntity);

          _scene->addEntity(_sunEntity);
          _hasSun = true;


          _camera->lookAt(
              {0.0, 2.0, 8.0},
              {0.0, 0.0, 0.0},
              {0.0, 1.0, 0.0});

          filament::Renderer::ClearOptions clearOptions;
          clearOptions.clear = true;
          clearOptions.clearColor = {0.04, 0.07, 0.10, 1.0};

          _renderer->setClearOptions(clearOptions);

          _metalView.delegate = self;
#if TARGET_OS_SIMULATOR
          if (_glView) {
            SWYTCHOSimulatorFrameTarget *target =
                [[SWYTCHOSimulatorFrameTarget alloc] init];
            __weak SWYTCHONativeHouseComponentView *weakSelf = self;
            target.tick = ^{
              [weakSelf drawFrame];
            };
            _glDisplayLink = [CADisplayLink displayLinkWithTarget:target
                selector:@selector(onFrame:)];
            _glDisplayLink.preferredFramesPerSecond = 15;
            _glDisplayLink.paused = YES;
            [_glDisplayLink addToRunLoop:[NSRunLoop mainRunLoop]
                forMode:NSRunLoopCommonModes];
          }
#endif
          NSLog(@"SWYTCHO_FILAMENT: %@ engine initialized",
                backend == filament::Engine::Backend::OPENGL
                    ? @"OpenGL ES" : @"Metal");
        } // Core Filament objects available.
      }
    }

    _statusLabel = [[UILabel alloc] initWithFrame:CGRectZero];
    _statusLabel.textAlignment = NSTextAlignmentCenter;
    _statusLabel.numberOfLines = 0;
    _statusLabel.font =
        [UIFont systemFontOfSize:13 weight:UIFontWeightMedium];
    _statusLabel.textColor = [UIColor whiteColor];

    _statusLabel.text = (_engine && _renderer && _filamentView && _scene &&
                         _camera && _swapChain && _assetLoader && _resourceLoader &&
                         _materialProvider && _textureDecoder)
        ? @"SWYTCHO Filament initialized\nChoose a building to load"
        : @"SWYTCHO: native renderer unavailable";

    if (_diagnosticStage == 0) {
      _statusLabel.text = @"SWYTCHO diagnostic: native rendering disabled";
    } else if (_engine && _renderer && _filamentView && _scene &&
               _camera && _swapChain) {
      if (_diagnosticStage == 1) {
        _statusLabel.text = @"SWYTCHO diagnostic: initialized, frames disabled";
      } else if (_diagnosticStage == 2) {
        _statusLabel.text = @"SWYTCHO diagnostic: empty scene";
      }
    }

    _statusLabel.userInteractionEnabled = NO;
    [self addSubview:_statusLabel];
    [self resetModelOrbit];
    [self installModelGestures:[self renderSurface]];
    _applicationActive = UIApplication.sharedApplication.applicationState == UIApplicationStateActive;
    NSNotificationCenter *activityCenter = [NSNotificationCenter defaultCenter];
    [activityCenter addObserver:self selector:@selector(handleApplicationActivity:)
                           name:UIApplicationWillResignActiveNotification object:nil];
    [activityCenter addObserver:self selector:@selector(handleApplicationActivity:)
                           name:UIApplicationDidBecomeActiveNotification object:nil];
  }

  return self;
}

- (UIView *)renderSurface {
#if TARGET_OS_SIMULATOR
  if (_glView) return _glView;
#endif
  return _metalView;
}

- (CGSize)renderDrawableSize {
#if TARGET_OS_SIMULATOR
  if (_glView) {
    return CGSizeMake(std::ceil(_glView.bounds.size.width * _glView.layer.contentsScale),
                      std::ceil(_glView.bounds.size.height * _glView.layer.contentsScale));
  }
#endif
  return _metalView ? _metalView.drawableSize : CGSizeZero;
}

- (void)layoutSubviews {
  [super layoutSubviews];

  UIView *surface = [self renderSurface];
  surface.frame = self.bounds;
#if TARGET_OS_SIMULATOR
  if (_metalView && self.bounds.size.width >= 1 && self.bounds.size.height >= 1) {
    const CGSize size = CGSizeMake(std::ceil(self.bounds.size.width),
                                  std::ceil(self.bounds.size.height));
    if (!CGSizeEqualToSize(_metalView.drawableSize, size)) {
      _metalView.drawableSize = size;
    }
  }
#endif
  _statusLabel.frame = CGRectInset(self.bounds, 16, 16);
  if (_floorSelector) {
    _floorSelector.frame = CGRectMake(0, std::max(0.0, double(self.bounds.size.height) - 42.0),
                                      self.bounds.size.width, 42);
  }

  [self updateRenderingState];
}

- (void)didMoveToWindow {
  [super didMoveToWindow];
  [self updateRenderingState];
}

- (void)handleApplicationActivity:(NSNotification *)notification {
  // UIKit delivers these application lifecycle notifications on the main thread.
  _applicationActive = [notification.name isEqualToString:UIApplicationDidBecomeActiveNotification];
  [self pauseOverviewOrbit];
  [self updateRenderingState];
}

- (void)resetPerformanceWindow {
  _performanceWindowStart = 0;
  _performanceAttempts = 0;
  _performanceAccepted = 0;
  _performanceCpuSeconds = 0;
  _performanceMaxCpuSeconds = 0;
}

- (void)recordFrameSubmission:(bool)accepted cpuSeconds:(double)seconds {
  // Aggregate CPU submission diagnostics only; not GPU completion or display FPS.
  if (!_modelInScene) return;
  const CFTimeInterval now = CACurrentMediaTime();
  if (_performanceWindowStart == 0) _performanceWindowStart = now;
  ++_performanceAttempts;
  if (accepted) ++_performanceAccepted;
  _performanceCpuSeconds += seconds;
  _performanceMaxCpuSeconds = std::max(_performanceMaxCpuSeconds, seconds);
  const double elapsed = now - _performanceWindowStart;
  if (elapsed < 5.0) return;
  NSLog(@"SWYTCHO_PERF: window=%.2fs attempts=%u accepted=%u skipped=%u submitFPS=%.1f cpuAvgMs=%.2f cpuMaxMs=%.2f",
        elapsed, _performanceAttempts, _performanceAccepted,
        _performanceAttempts - _performanceAccepted, _performanceAccepted / elapsed,
        1000.0 * _performanceCpuSeconds / _performanceAttempts,
        1000.0 * _performanceMaxCpuSeconds);
  [self resetPerformanceWindow];
}

- (void)updateRenderingState {
  if (![self renderSurface]) {
    return;
  }

  const CGSize size = [self renderDrawableSize];
  const bool ready = _diagnosticStage >= 2 && self.window != nil && _applicationActive &&
      _engine && _swapChain && _renderer && _filamentView && _scene && _camera &&
      size.width >= 1 && size.height >= 1;

  if (ready) {
    [self updateViewportForSize:size];
  }

  BOOL wasPaused = _metalView ? _metalView.paused : YES;
#if TARGET_OS_SIMULATOR
  if (_glDisplayLink) wasPaused = _glDisplayLink.paused;
#endif
  if (wasPaused != !ready) {
    NSLog(@"SWYTCHO_DIAG: frame loop %@ drawable=%.0fx%.0f",
          ready ? @"enabled" : @"paused", size.width, size.height);
  }
  if (!ready) {
    _lastCableFrame = 0;
    [self pauseOverviewOrbit];
    [self resetPerformanceWindow];
  }
  _metalView.paused = !ready;
#if TARGET_OS_SIMULATOR
  _glDisplayLink.paused = !ready;
#endif
}

- (void)mtkView:(MTKView *)view
    drawableSizeWillChange:(CGSize)size {
  [self updateViewportForSize:size];
}

- (void)updateViewportForSize:(CGSize)size {
  if (!_filamentView || !_camera ||
      size.width < 1 || size.height < 1) {
    return;
  }

  uint32_t width = static_cast<uint32_t>(size.width);
  uint32_t height = static_cast<uint32_t>(size.height);

  const bool viewportChanged = width != _viewportWidth || height != _viewportHeight;
  if (!viewportChanged && _projectionNear == _cameraNear && _projectionFar == _cameraFar) return;
  if (viewportChanged) {
    _filamentView->setViewport({0, 0, width, height});
    _viewportWidth = width;
    _viewportHeight = height;
  }
  _projectionNear = _cameraNear;
  _projectionFar = _cameraFar;

  double aspect =
      static_cast<double>(width) / static_cast<double>(height);

  _camera->setProjection(
      45.0,
      aspect,
      _cameraNear,
      _cameraFar);
}

- (void)drawInMTKView:(MTKView *)view {
  [self drawFrame];
}

- (void)drawFrame {
  const CGSize drawable = [self renderDrawableSize];
  if (_diagnosticStage < 2 || !self.window ||
      !_engine || !_renderer || !_swapChain || !_filamentView || !_scene ||
      !_camera || drawable.width < 1 || drawable.height < 1 ||
      !_applicationActive || UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
    _lastCableFrame = 0;
    return;
  }

  if (_modelLoading && _currentAsset && _resourceLoader) {
    _resourceLoader->asyncUpdateLoad();

    if (_resourceLoader->asyncGetLoadProgress() >= 1.0f) {
      _modelLoading = false;

      // Bind against the live GLB hierarchy before releasing source data.
      [self bindFloorMetadata];
      [self bindElectricalCables];
      // Source data is needed by gltfio until resource loading completes.
      _currentAsset->releaseSourceData();
      _resourceLoader->evictResourceData();

      NSLog(@"SWYTCHO_DIAG: adding model entities=%lu",
            (unsigned long)_currentAsset->getEntityCount());
      _scene->addEntities(
          _currentAsset->getEntities(),
          _currentAsset->getEntityCount()
      );

      _modelInScene = true;
      [self pauseOverviewOrbit];
      // Apply the current payload before the first visible model frame.
      [self updateElectricalFlow];
      [self createFloorSelector];
      _modelEventPending = true;
      _statusLabel.hidden = YES;

      NSLog(@"SWYTCHO_FILAMENT: Building added to scene");
      if (_selectedFloor >= 0 && ![self applySelectedFloor:_selectedFloor]) {
        [self emitFloorSelected:-1];
      }
    }
  }


  [self advanceFloorCamera];
  [self advanceOverviewOrbit];
  [self advanceElectricalAnimation];

  if (!_firstFrameAttemptLogged) {
    _firstFrameAttemptLogged = true;
    NSLog(@"SWYTCHO_DIAG: first beginFrame drawable=%.0fx%.0f",
          drawable.width, drawable.height);
  }

  const CFTimeInterval submitStart = CACurrentMediaTime();
  const bool accepted = _renderer->beginFrame(_swapChain);
  if (accepted) {
    if (!_firstFrameSubmitted) NSLog(@"SWYTCHO_DIAG: first beginFrame accepted");
    _renderer->render(_filamentView);
    if (!_firstFrameSubmitted) NSLog(@"SWYTCHO_DIAG: first render returned");
    _renderer->endFrame();
    [self recordFrameSubmission:true cpuSeconds:CACurrentMediaTime() - submitStart];
    if (!_firstFrameSubmitted) {
      _firstFrameSubmitted = true;
      NSLog(@"SWYTCHO_DIAG: first frame submitted");
    }
    // This counts accepted CPU submissions, not verified GPU completions.
    // Delay geometry loading to keep startup failure diagnostics meaningful.
    if (_submittedWarmupFrames < kSWYTCHOWarmupFrames &&
        ++_submittedWarmupFrames == kSWYTCHOWarmupFrames) {
      NSLog(@"SWYTCHO_DIAG: warmup submitted=%u", _submittedWarmupFrames);
      if (_diagnosticStage >= 3 && !_modelPath.empty()) {
        [self loadSelectedModelPack];
      }
    }
    if (_modelInScene && !_firstModelFrameSubmitted) {
      _firstModelFrameSubmitted = true;
      NSLog(@"SWYTCHO_DIAG: first model frame submitted (CPU)");
    }
    if (_modelEventPending) {
      [self emitLoadedModelPack];
    }
  } else {
    [self recordFrameSubmission:false cpuSeconds:CACurrentMediaTime() - submitStart];
  }
}

- (void)emitLoadedModelPack {
  if (!_modelInScene || !_eventEmitter || !_loadedModelPackInfo) return;
  _modelEventPending = false;
  NSString *modelId = _loadedModelPackInfo[@"modelId"];
  if (![modelId isKindOfClass:[NSString class]] || modelId.length == 0) return;
  NSString *path = _loadedModelPackInfo[@"electricalNetworkPath"];
  NSString *network = @"";
  if ([path isKindOfClass:[NSString class]] && path.length > 0) {
    NSError *error = nil;
    network = [NSString stringWithContentsOfFile:path
                                       encoding:NSUTF8StringEncoding error:&error];
    if (!network) {
      NSLog(@"SWYTCHO_MODELPACK: electrical network read failed %@", error);
      network = @"";
    }
  }
  const auto emitter = std::static_pointer_cast<const SWYTCHONativeHouseEventEmitter>(_eventEmitter);
  SWYTCHONativeHouseEventEmitter::OnModelPackLoaded event{};
  event.modelId = modelId.UTF8String ?: "";
  event.electricalNetworkJson = network.UTF8String ?: "";
  emitter->onModelPackLoaded(event);
  NSLog(@"SWYTCHO_ENGINE: ModelPack event emitted %@ networkChars=%lu",
        modelId, (unsigned long)network.length);
}

- (void)unloadCurrentModel {
  [self resetPerformanceWindow];
  [self resetElectricalBindings];
  [self resetFloorBindings];
  _firstModelFrameSubmitted = false;
  _modelEventPending = false;
  _modelCameraDistance = 0.0;
  if (!_currentAsset || !_assetLoader) {
    return;
  }

  if (_modelLoading && _resourceLoader) {
    _resourceLoader->asyncCancelLoad();
  }

  if (_modelInScene && _scene) {
    _scene->removeEntities(
        _currentAsset->getEntities(),
        _currentAsset->getEntityCount()
    );
  }

  _assetLoader->destroyAsset(_currentAsset);
  _currentAsset = nullptr;
  _modelLoading = false;
  _modelInScene = false;

  if (_resourceLoader) {
    _resourceLoader->evictResourceData();
  }
}

- (BOOL)loadGLBAtPath:(NSString *)path {
  [self unloadCurrentModel];

  if (!_engine || !_scene || !_camera || !_assetLoader ||
      !_resourceLoader || !_textureDecoder) {
    NSLog(@"SWYTCHO_FILAMENT: Loader not initialized");
    return NO;
  }

  NSError *readError = nil;
  NSData *data = [NSData dataWithContentsOfFile:path
                                       options:NSDataReadingMappedIfSafe
                                         error:&readError];

  if (!data || data.length == 0 ||
      data.length > std::numeric_limits<uint32_t>::max()) {
    NSLog(@"SWYTCHO_FILAMENT: GLB read error %@", readError);
    return NO;
  }

#if TARGET_OS_SIMULATOR
  // Pass -SWYTCHOOriginalMaterials YES at launch to compare the original PBR
  // materials in the same binary, if the simulator supports launch arguments.
  if (![[NSUserDefaults standardUserDefaults] boolForKey:@"SWYTCHOOriginalMaterials"]) {
    data = SWYTCHOSimulatorUnlitGLB(data);
    if (!data) {
      NSLog(@"SWYTCHO_DIAG: unable to construct simulator unlit GLB");
      return NO;
    }
  } else {
    NSLog(@"SWYTCHO_DIAG: simulator original materials selected");
  }
#endif

  _currentAsset = _assetLoader->createAsset(
      static_cast<const uint8_t *>(data.bytes),
      static_cast<uint32_t>(data.length)
  );

  if (!_currentAsset) {
    NSLog(@"SWYTCHO_FILAMENT: Invalid GLB");
    return NO;
  }

  // ModelPacks currently use self-contained GLB geometry.
  // Reject unresolved external files rather than silently
  // rendering incomplete assets.
  if (_currentAsset->getResourceUriCount() != 0) {
    NSLog(@"SWYTCHO_FILAMENT: External GLB resources need loading");
    [self unloadCurrentModel];
    return NO;
  }

  if (!_resourceLoader->asyncBeginLoad(_currentAsset)) {
    NSLog(@"SWYTCHO_FILAMENT: Resource loading failed to start");
    [self unloadCurrentModel];
    return NO;
  }

  _modelLoading = true;
  _modelInScene = false;

  // Universal initial camera framing from GLB bounds.
  // Each ModelPack's config.json will refine this later.
  auto bounds = _currentAsset->getBoundingBox();
  auto center = bounds.center();
  auto half = bounds.extent();

  if (bounds.isEmpty()) {
    NSLog(@"SWYTCHO_FILAMENT: GLB bounding box is empty");
    [self unloadCurrentModel];
    return NO;
  }

  // Fit a bounding sphere into the vertical and horizontal field of view.
  // Camera orientation will later follow config.json for each model.
  const float radius = std::max(
      std::sqrt(half.x * half.x + half.y * half.y + half.z * half.z),
      0.5f);
  const CGSize drawable = [self renderDrawableSize];
  const double aspect = drawable.height > 0
      ? static_cast<double>(drawable.width / drawable.height)
      : 1.0;
  const double verticalHalfFov = 45.0 * 3.141592653589793 / 360.0;
  const double horizontalHalfFov = std::atan(std::tan(verticalHalfFov) * aspect);
  const double limitedHalfFov = std::min(verticalHalfFov, horizontalHalfFov);
  const double distance = static_cast<double>(radius) /
      std::sin(std::max(0.1, limitedHalfFov)) * 1.2;

  _cameraNear = std::max(0.01, distance / 2000.0);
  _cameraFar = std::max(500.0, distance + static_cast<double>(radius) * 4.0);

  _modelCenterX = center.x;
  _modelCenterY = center.y;
  _modelCenterZ = center.z;
  _modelCameraDistance = distance;
  // Immutable default framing for this asset, independent of previous gestures.
  _overviewPose = {center.x, center.y, center.z, distance, 0.0, 0.0, 1.0};
  [self resetModelOrbit];
  [self applyModelCamera];
  [self updateViewportForSize:[self renderDrawableSize]];

  _statusLabel.hidden = NO;
  _statusLabel.text = @"Loading 3D building...";

  NSLog(@"SWYTCHO_FILAMENT: GLB accepted, resources loading");

  return YES;
}


- (void)resetModelOrbit {
  _orbitYaw = 0.0;
  _orbitPitch = _cameraMode == "top" ? 1.5707963267948966 : 0.0;
  _zoomFactor = 1.0;
  [self pauseOverviewOrbit];
}

- (void)pauseOverviewOrbit {
  _overviewOrbitLastFrame = 0;
  _overviewOrbitResumeAfter = CACurrentMediaTime() + kSWYTCHOOverviewIdleDelay;
}

- (void)advanceOverviewOrbit {
  if (!_modelInScene || !_camera || _openFloor >= 0 || _floorCameraAnimating ||
      _cameraMode == "top") return;
  const auto active = [](UIGestureRecognizer *gesture) {
    return gesture.state == UIGestureRecognizerStateBegan ||
        gesture.state == UIGestureRecognizerStateChanged;
  };
  if (active(_orbitGesture) || active(_zoomGesture)) {
    [self pauseOverviewOrbit];
    return;
  }
  const CFTimeInterval now = CACurrentMediaTime();
  if (now < _overviewOrbitResumeAfter) return;
  if (_overviewOrbitLastFrame == 0) {
    // Continue from the actual manually selected yaw rather than jumping to zero.
    _overviewOrbitPhase = std::asin(std::max(-1.0, std::min(1.0,
        _orbitYaw / kSWYTCHOOverviewYawLimit)));
    _overviewOrbitLastFrame = now;
    return;
  }
  // Do not catch up elapsed animation time after app suspension or a slow frame.
  const double dt = std::max(0.0, std::min(0.05, now - _overviewOrbitLastFrame));
  _overviewOrbitLastFrame = now;
  _overviewOrbitPhase = std::remainder(_overviewOrbitPhase +
      dt * 6.283185307179586 / kSWYTCHOOverviewPeriod, 6.283185307179586);
  _orbitYaw = kSWYTCHOOverviewYawLimit * std::sin(_overviewOrbitPhase);
  [self applyModelCamera];
}

- (void)applyModelCamera {
  if (!_camera || _modelCameraDistance <= 0.0) return;
  const double x = _modelCenterX, y = _modelCenterY, z = _modelCenterZ;
  const double distance = _modelCameraDistance * _zoomFactor;
  const double cp = std::cos(_orbitPitch), sp = std::sin(_orbitPitch);
  const double cy = std::cos(_orbitYaw), sy = std::sin(_orbitYaw);
  // Analytic up vector remains valid even for an exact overhead camera.
  _camera->lookAt({x + distance * cp * sy, y + distance * sp,
                   z + distance * cp * cy}, {x, y, z},
                  {-sp * sy, cp, -sp * cy});
}

- (void)installModelGestures:(UIView *)surface {
  if (!surface) return;
  surface.userInteractionEnabled = YES;
  surface.multipleTouchEnabled = YES;
  _orbitGesture = [[UIPanGestureRecognizer alloc] initWithTarget:self
      action:@selector(handleModelPan:)];
  _orbitGesture.minimumNumberOfTouches = 1;
  _orbitGesture.maximumNumberOfTouches = 1;
  _zoomGesture = [[UIPinchGestureRecognizer alloc] initWithTarget:self
      action:@selector(handleModelPinch:)];
  _pickGesture = [[UITapGestureRecognizer alloc] initWithTarget:self
      action:@selector(handleModelTap:)];
  _orbitGesture.delegate = self;
  _zoomGesture.delegate = self;
  _pickGesture.delegate = self;
  [_pickGesture requireGestureRecognizerToFail:_orbitGesture];
  [_pickGesture requireGestureRecognizerToFail:_zoomGesture];
  [surface addGestureRecognizer:_orbitGesture];
  [surface addGestureRecognizer:_zoomGesture];
  [surface addGestureRecognizer:_pickGesture];
  NSLog(@"SWYTCHO_INTERACTION: orbit, pinch and tap installed");
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gesture shouldReceiveTouch:(UITouch *)touch {
  if (gesture == _orbitGesture || gesture == _zoomGesture || gesture == _pickGesture)
    [self pauseOverviewOrbit];
  return YES;
}

- (BOOL)gestureRecognizerShouldBegin:(UIGestureRecognizer *)gesture {
  if (gesture == _orbitGesture || gesture == _zoomGesture || gesture == _pickGesture) {
    return _modelInScene && _currentAsset && _camera && self.window != nil &&
        !_floorCameraAnimating;
  }
  return YES;
}

// Give the native viewer priority over an enclosing scroll view only when
// its own recognizer succeeds. Swipes outside the viewer still scroll.
- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gesture
    shouldBeRequiredToFailByGestureRecognizer:(UIGestureRecognizer *)other {
  if (gesture != _orbitGesture && gesture != _zoomGesture) return NO;
  UIView *ancestor = [self renderSurface].superview;
  while (ancestor) {
    if ([ancestor isKindOfClass:[UIScrollView class]] &&
        other == ((UIScrollView *)ancestor).panGestureRecognizer) return YES;
    ancestor = ancestor.superview;
  }
  return NO;
}

- (void)handleModelPan:(UIPanGestureRecognizer *)gesture {
  if (!_modelInScene || !_camera || _floorCameraAnimating || ![NSThread isMainThread]) return;
  [self pauseOverviewOrbit];
  if (gesture.state == UIGestureRecognizerStateBegan) {
    NSLog(@"SWYTCHO_INTERACTION: orbit began");
  }
  if (gesture.state == UIGestureRecognizerStateBegan ||
      gesture.state == UIGestureRecognizerStateChanged) {
    const CGPoint delta = [gesture translationInView:gesture.view];
    [gesture setTranslation:CGPointZero inView:gesture.view];
    const double yaw = _orbitYaw - delta.x * 0.008;
    if (_openFloor < 0) {
      _orbitYaw = std::max(-kSWYTCHOOverviewYawLimit, std::min(kSWYTCHOOverviewYawLimit, yaw));
      if (delta.y != 0.0) {
        const double upper = _cameraMode == "top" ? 1.5707963267948966 : kSWYTCHOOverviewPitchLimit;
        _orbitPitch = std::max(0.0, std::min(upper, _orbitPitch + delta.y * 0.008));
      }
    } else {
      _orbitYaw = std::remainder(yaw, 6.283185307179586);
      if (delta.y != 0.0) {
        _orbitPitch = std::max(1.0821041362364843, std::min(1.5707963267948966, _orbitPitch + delta.y * 0.008));
      }
    }
    [self applyModelCamera];
  }
}

- (void)handleModelPinch:(UIPinchGestureRecognizer *)gesture {
  if (!_modelInScene || !_camera || _floorCameraAnimating || ![NSThread isMainThread]) return;
  [self pauseOverviewOrbit];
  if (gesture.state == UIGestureRecognizerStateBegan) {
    NSLog(@"SWYTCHO_INTERACTION: pinch began");
  }
  if ((gesture.state == UIGestureRecognizerStateBegan ||
       gesture.state == UIGestureRecognizerStateChanged) &&
      std::isfinite(gesture.scale) && gesture.scale > 0.0) {
    _zoomFactor = std::max(0.35, std::min(3.0, _zoomFactor / gesture.scale));
    gesture.scale = 1.0;
    [self applyModelCamera];
  }
}

- (void)handleModelTap:(UITapGestureRecognizer *)gesture {
  if (gesture.state != UIGestureRecognizerStateRecognized || !_modelInScene ||
      !_filamentView || !_currentAsset || _floorCameraAnimating || ![NSThread isMainThread]) return;
  [self pauseOverviewOrbit];
  if ([[NSUserDefaults standardUserDefaults] boolForKey:@"SWYTCHODisablePicking"]) return;
  UIView *surface = [self renderSurface];
  const CGSize points = surface.bounds.size;
  const CGSize pixels = [self renderDrawableSize];
  if (points.width < 1 || points.height < 1 || pixels.width < 1 || pixels.height < 1) return;
  const CGPoint p = [gesture locationInView:surface];
  if (!CGRectContainsPoint(surface.bounds, p)) return;
  const uint32_t x = static_cast<uint32_t>(std::min<double>(pixels.width - 1,
      std::max<double>(0, std::floor(p.x * pixels.width / points.width))));
  const uint32_t y = static_cast<uint32_t>(std::min<double>(pixels.height - 1,
      std::max<double>(0, pixels.height - 1 - std::floor(p.y * pixels.height / points.height))));
  const uint64_t version = _modelRequestVersion;
  const uint64_t epoch = ++_pickEpoch;
  __weak SWYTCHONativeHouseComponentView *weakSelf = self;
  NSLog(@"SWYTCHO_INTERACTION: pick requested x=%u y=%u", x, y);
  _filamentView->pick(x, y, [weakSelf, version, epoch](const filament::View::PickingQueryResult &result) {
    const utils::Entity entity = result.renderable;
    dispatch_async(dispatch_get_main_queue(), ^{
      SWYTCHONativeHouseComponentView *strongSelf = weakSelf;
      if (strongSelf) [strongSelf handlePickedEntity:entity requestVersion:version pickEpoch:epoch];
    });
  });
}

- (void)handlePickedEntity:(utils::Entity)entity requestVersion:(uint64_t)version
                pickEpoch:(uint64_t)epoch {
  if (version != _modelRequestVersion || epoch != _pickEpoch || !_currentAsset ||
      !_modelInScene || _floorCameraAnimating || !self.window) return;
  if (entity.isNull()) {
    NSLog(@"SWYTCHO_INTERACTION: pick missed");
    return;
  }
  const auto *entities = _currentAsset->getRenderableEntities();
  const size_t count = _currentAsset->getRenderableEntityCount();
  if (!entities || std::find(entities, entities + count, entity) == entities + count) return;
  // Wires are presentation geometry, not selectable equipment or floors.
  if (_wireMeshes.count(entity)) return;
  const auto floor = _meshFloor.find(entity);
  if (_openFloor >= 0 && (floor == _meshFloor.end() || floor->second != _openFloor)) return;
  if (_openFloor < 0 && floor != _meshFloor.end() && !_equipmentMeshes.count(entity)) {
    if (_eventEmitter && [self applySelectedFloor:floor->second]) {
      [self emitFloorSelected:floor->second];
    }
    return;
  }
  // Resolve a logical asset, not a material primitive or guessed mesh name.
  // An unmapped wall/facade/room never generates a fake appliance event.
  const auto &lookup = _openFloor < 0 ? _meshOverviewRoot : _meshObjectRoot;
  const auto mapped = lookup.find(entity);
  if (mapped == lookup.end()) return;
  const auto object = _objectRoots.find(mapped->second);
  if (object == _objectRoots.end()) return;
  const auto &binding = object->second;
  if (_openFloor < 0 && !binding.overviewEquipment) return;
  const int32_t ordinal = floor == _meshFloor.end() ? -1 : floor->second;
  NSLog(@"SWYTCHO_OBJECT: selected assetKey=%s node=%s category=%s floor=%d fallback=%d",
        binding.assetKey.c_str(), binding.nodeName.c_str(), binding.category.c_str(),
        ordinal, binding.fallbackKey);
  if (_eventEmitter) {
    const auto emitter = std::static_pointer_cast<const SWYTCHONativeHouseEventEmitter>(_eventEmitter);
    SWYTCHONativeHouseEventEmitter::OnObjectSelected event{};
    event.assetKey = binding.assetKey;
    event.nodeName = binding.nodeName;
    event.category = binding.category;
    event.floor = ordinal;
    emitter->onObjectSelected(event);
  }
}

// Phase 4: use the same authored mesh names and cadence as Android.
// No mesh creation, extra animation timers or material mutation.
- (void)resetElectricalBindings {
  _cableModelId.clear();
  _cableTracks.clear();
  _wireMeshes.clear();
  _phaseMeshes.clear();
  _energizedCables.clear();
  _lastCableFrame = 0;
  _loggedCableAnimation = false;
}

- (void)bindElectricalCables {
  [self resetElectricalBindings];
  if (!_currentAsset || !_engine) return;
  // First discover every authored wire, even if network metadata is invalid.
  // Unbound phase meshes must never become visible as false energized wires.
  std::map<std::string, SWYTCHOCableBinding> authored;
  const std::string prefix = "swytcho_wire__";
  const auto *meshes = _currentAsset->getRenderableEntities();
  const size_t meshCount = _currentAsset->getRenderableEntityCount();
  for (size_t i = 0; meshes && i < meshCount; ++i) {
    const char *raw = _currentAsset->getName(meshes[i]);
    if (!raw) continue;
    const std::string name(raw);
    if (name.compare(0, prefix.size(), prefix) != 0) continue;
    const auto split = name.rfind("__");
    if (split == std::string::npos || split <= prefix.size()) continue;
    const auto id = name.substr(prefix.size(), split - prefix.size());
    const auto suffix = name.substr(split + 2);
    _wireMeshes.insert(meshes[i]);
    if (suffix == "base") {
      authored[id].base.push_back(meshes[i]);
    } else if (suffix.compare(0, 6, "phase_") == 0) {
      _phaseMeshes.insert(meshes[i]);
      if (suffix.size() == 7 && suffix[6] >= '0' && suffix[6] <= '3') {
        authored[id].phases[suffix[6] - '0'].push_back(meshes[i]);
      }
    }
  }
  NSDictionary *network = SWYTCHOReadMetadata(_loadedModelPackInfo[@"electricalNetworkPath"]);
  NSString *model = SWYTCHOString(_loadedModelPackInfo[@"modelId"]);
  id version = network[@"schemaVersion"];
  id connections = network[@"connections"];
  if (!model.length || ![version isKindOfClass:[NSNumber class]] || [version doubleValue] != 1.0 ||
      ![SWYTCHOString(network[@"modelId"]) isEqualToString:model] ||
      ![connections isKindOfClass:[NSArray class]]) {
    NSLog(@"SWYTCHO_WIRE: no compatible network; overlays hidden count=%lu", (unsigned long)_phaseMeshes.size());
    return;
  }
  std::set<std::string> ids;
  for (id item in connections) {
    NSString *key = [item isKindOfClass:[NSDictionary class]] ? SWYTCHOString(item[@"id"]) : @"";
    if (!key.length || !ids.insert(key.UTF8String).second) {
      NSLog(@"SWYTCHO_WIRE: invalid or duplicate connection ID; overlays disabled");
      return;
    }
  }
  _cableModelId = model.UTF8String;
  size_t complete = 0, baseCount = 0, boundPhaseCount = 0, missingBase = 0;
  for (const auto &id : ids) {
    auto &track = authored[id];
    if (track.complete()) ++complete;
    if (track.base.empty()) ++missingBase;
    baseCount += track.base.size();
    for (const auto &phase : track.phases) boundPhaseCount += phase.size();
    _cableTracks.emplace(id, std::move(track));
  }
  NSLog(@"SWYTCHO_WIRE: bound connections=%lu/%lu baseEntities=%lu phaseEntities=%lu missingBase=%lu missingPhases=%lu unboundPhases=%lu",
        (unsigned long)complete, (unsigned long)ids.size(), (unsigned long)baseCount,
        (unsigned long)boundPhaseCount, (unsigned long)missingBase,
        (unsigned long)(ids.size() - complete), (unsigned long)(_phaseMeshes.size() - boundPhaseCount));
}

- (void)updateElectricalFlow {
  // Decode only on prop changes or a newly loaded asset. Invalid/stale state
  // fails closed; missing connection states default to de-energized.
  std::set<std::string> active;
  std::map<std::string, double> speeds;
  if (!_cableModelId.empty() && !_flowStateJson.empty() && _flowStateJson.size() <= 4 * 1024 * 1024) {
    NSData *data = [NSData dataWithBytes:_flowStateJson.data() length:_flowStateJson.size()];
    id json = [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr];
    NSDictionary *root = [json isKindOfClass:[NSDictionary class]] ? json : nil;
    id version = root[@"schemaVersion"], cables = root[@"cables"];
    NSString *model = SWYTCHOString(root[@"modelId"]);
    bool valid = [version isKindOfClass:[NSNumber class]] && [version doubleValue] == 1.0 &&
        model.length && _cableModelId == std::string(model.UTF8String) &&
        [cables isKindOfClass:[NSArray class]];
    std::set<std::string> seen;
    if (valid) {
      for (id item in cables) {
        if (![item isKindOfClass:[NSDictionary class]]) { valid = false; break; }
        NSString *key = SWYTCHOString(item[@"connectionId"]);
        id on = item[@"energized"];
        if (!key.length || !on || CFGetTypeID((__bridge CFTypeRef)on) != CFBooleanGetTypeID()) {
          valid = false; break;
        }
        const std::string connectionId(key.UTF8String);
        if (!_cableTracks.count(connectionId) || !seen.insert(connectionId).second) { valid = false; break; }
        id speed = item[@"pulseSpeed"];
        if (![speed isKindOfClass:[NSNumber class]] ||
            CFGetTypeID((__bridge CFTypeRef)speed) == CFBooleanGetTypeID() ||
            !std::isfinite([speed doubleValue]) || [speed doubleValue] < 0.0) {
          valid = false; break;
        }
        if ([on boolValue]) {
          active.insert(connectionId);
          speeds.emplace(connectionId, std::min(6.0, [speed doubleValue]));
        }
      }
    }
    if (!valid) {
      active.clear();
      speeds.clear();
      NSLog(@"SWYTCHO_WIRE: rejected flow payload (schema, model, connection or speed mismatch)");
    }
  }
  for (auto &entry : _cableTracks) {
    const bool on = active.count(entry.first) != 0;
    if (!on || !_energizedCables.count(entry.first)) entry.second.phaseProgress = 0.0;
    entry.second.pulseSpeed = on ? speeds.at(entry.first) : 0.0;
  }
  _energizedCables.swap(active);
  // Do not accumulate elapsed time while all connections are off.
  if (_energizedCables.empty()) _lastCableFrame = 0;
  [self applyCableVisibility];
  size_t drawable = 0;
  for (const auto &id : _energizedCables) {
    const auto found = _cableTracks.find(id);
    if (found != _cableTracks.end() && found->second.complete()) ++drawable;
  }
  NSLog(@"SWYTCHO_WIRE: energized=%lu/%lu drawable=%lu animatedPhaseCount=4",
        (unsigned long)_energizedCables.size(), (unsigned long)_cableTracks.size(), (unsigned long)drawable);
}

- (void)applyCableVisibility {
  if (!_modelInScene || !_scene || !_currentAsset) return;
  // Reconcile every phase on state/floor changes, including unbound meshes.
  // GLB materials retain authored colors (same contract as Android).
  std::set<utils::Entity> wanted;
  for (const auto &id : _energizedCables) {
    const auto found = _cableTracks.find(id);
    if (found == _cableTracks.end() || !found->second.complete()) continue;
    for (auto entity : found->second.phases[found->second.phase()]) {
      const auto floor = _meshFloor.find(entity);
      if (_openFloor < 0 || (floor != _meshFloor.end() && floor->second == _openFloor)) wanted.insert(entity);
    }
  }
  for (auto entity : _phaseMeshes) {
    const bool show = wanted.count(entity) != 0;
    const bool present = _scene->hasEntity(entity);
    if (show && !present) _scene->addEntity(entity);
    else if (!show && present) _scene->remove(entity);
  }
}

- (void)advanceElectricalAnimation {
  if (!_modelInScene || !_scene || !_currentAsset || _energizedCables.empty()) {
    _lastCableFrame = 0;
    return;
  }
  const CFTimeInterval now = CACurrentMediaTime();
  const double elapsed = _lastCableFrame > 0 ? now - _lastCableFrame : 0;
  _lastCableFrame = now;
  // Ignore long pause/background gaps; clamp short gaps as on Android.
  const double dt = elapsed > 0.25 ? 0.0 : std::max(0.0, std::min(elapsed, kSWYTCHOMaxAnimationDelta));
  if (dt <= 0) return;
  size_t changed = 0;
  for (const auto &id : _energizedCables) {
    const auto found = _cableTracks.find(id);
    if (found == _cableTracks.end() || !found->second.complete()) continue;
    auto &track = found->second;
    const int oldPhase = track.phase();
    if (!track.advance(dt)) continue;
    // Only touch changed tracks. applyCableVisibility handles floor/state changes.
    for (auto entity : track.phases[oldPhase]) {
      if (_scene->hasEntity(entity)) _scene->remove(entity);
    }
    for (auto entity : track.phases[track.phase()]) {
      const auto floor = _meshFloor.find(entity);
      const bool show = _openFloor < 0 ||
          (floor != _meshFloor.end() && floor->second == _openFloor);
      if (show && !_scene->hasEntity(entity)) _scene->addEntity(entity);
    }
    ++changed;
  }
  if (changed && !_loggedCableAnimation) {
    _loggedCableAnimation = true;
    NSLog(@"SWYTCHO_WIRE_ANIM: first phase advance tracks=%lu energized=%lu maxStepsPerSecond=24",
          (unsigned long)changed, (unsigned long)_energizedCables.size());
  }
}

// Phase 1: map only explicit ModelPack floor groups, with the same ordinal
// contract as Android. A facade without a mapped ancestor is never guessed.
- (void)bindFloorMetadata {
  [self resetFloorBindings];
  if (!_currentAsset || !_engine) return;
  NSDictionary *config = SWYTCHOReadMetadata(_loadedModelPackInfo[@"configurationPath"]);
  NSDictionary *nodes = SWYTCHOReadMetadata(_loadedModelPackInfo[@"nodesPath"]);
  id configVersion = config[@"schemaVersion"], nodesVersion = nodes[@"schemaVersion"];
  if (![configVersion isKindOfClass:[NSNumber class]] || [configVersion intValue] != 2 ||
      ![nodesVersion isKindOfClass:[NSNumber class]] || [nodesVersion intValue] != 2 ||
      ![config[@"selectableFloors"] isKindOfClass:[NSArray class]] ||
      ![nodes[@"nodes"] isKindOfClass:[NSArray class]]) {
    NSLog(@"SWYTCHO_FLOOR: floor metadata unavailable or unsupported schema");
    return; // overview remains usable
  }
  NSString *configID = SWYTCHOString(config[@"modelId"]);
  if (configID.length && ![configID isEqualToString:SWYTCHOString(_loadedModelPackInfo[@"modelId"])]) {
    NSLog(@"SWYTCHO_FLOOR: config modelId mismatch");
    return;
  }
  NSArray *declared = config[@"selectableFloors"];
  if (declared.count > INT32_MAX) return;
  auto &tm = _engine->getTransformManager();
  auto &rm = _engine->getRenderableManager();
  std::map<utils::Entity, int32_t> roots;
  std::set<std::string> ids, groupNames;
  for (NSUInteger index = 0; index < declared.count; ++index) {
    id entry = declared[index];
    if (![entry isKindOfClass:[NSDictionary class]]) continue;
    NSString *floorID = SWYTCHOString(entry[@"id"]);
    NSString *group = SWYTCHOString(entry[@"groupNodeName"]);
    NSString *label = SWYTCHOString(entry[@"label"]);
    if (!floorID.length || !group.length || !ids.insert(floorID.UTF8String).second ||
        !groupNames.insert(group.UTF8String).second) {
      NSLog(@"SWYTCHO_FLOOR: invalid or duplicate floor at ordinal=%lu", (unsigned long)index);
      // Ambiguous floor definitions fail closed; do not isolate the wrong floor.
      [self resetFloorBindings];
      return;
    }
    id ready = entry[@"floorGeometryReady"];
    if (ready && (![ready isKindOfClass:[NSNumber class]] || ![ready boolValue])) continue;
    utils::Entity root;
    if (_currentAsset->getEntitiesByName(group.UTF8String, nullptr, 0) != 1 ||
        _currentAsset->getEntitiesByName(group.UTF8String, &root, 1) != 1 ||
        !tm.getInstance(root).isValid()) {
      NSLog(@"SWYTCHO_FLOOR: missing or ambiguous group %@", group);
      continue;
    }
    const int32_t ordinal = static_cast<int32_t>(index);
    SWYTCHOFloorBinding binding;
    binding.id = floorID.UTF8String;
    binding.label = label.length ? label.UTF8String : floorID.UTF8String;
    binding.root = root;
    roots.emplace(root, ordinal);
    _floors.emplace(ordinal, std::move(binding));
  }

  // Exclude roof geometry and preserve Android's overview equipment precedence.
  // Inside an isolated floor, accept explicit selectable, keyed object metadata.
  std::set<utils::Entity> roofRoots, equipmentRoots, solarRoots;
  auto addNamedRoots = [&](NSString *name, std::set<utils::Entity> &out) {
    if (!name.length) return;
    const size_t count = _currentAsset->getEntitiesByName(name.UTF8String, nullptr, 0);
    if (!count) return;
    std::vector<utils::Entity> entities(count);
    const size_t found = _currentAsset->getEntitiesByName(name.UTF8String, entities.data(), count);
    out.insert(entities.begin(), entities.begin() + std::min(found, count));
  };
  NSString *roof = SWYTCHOString(config[@"roofGroup"]);
  if (roof.length) addNamedRoots(roof, roofRoots);
  std::set<utils::Entity> ambiguousRoots;
  NSUInteger metadataIndex = 0;
  NSUInteger fallbackKeys = 0;
  for (id node in nodes[@"nodes"]) {
    const NSUInteger index = metadataIndex++;
    if (![node isKindOfClass:[NSDictionary class]]) continue;
    NSString *name = SWYTCHOString(node[@"nodeName"]);
    if (!roof.length && [name isEqualToString:@"swytcho_floor_roof"]) addNamedRoots(name, roofRoots);
    id selectable = node[@"selectable"];
    if (![selectable isKindOfClass:[NSNumber class]] || ![selectable boolValue]) continue;
    NSString *category = [[SWYTCHOString(node[@"category"])
        stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] lowercaseString];
    if (!name.length || !category.length) continue;
    const bool overview = [@[@"solar", @"ev", @"dg", @"pump"] containsObject:category];
    if (overview) {
      addNamedRoots(name, equipmentRoots);
      if ([category isEqualToString:@"solar"]) addNamedRoots(name, solarRoots);
    }
    // Structural/route categories are not appliance identity, even if a pack
    // marks them selectable for a separate interaction mode.
    if ([@[@"floor", @"roof", @"building", @"room", @"wall", @"walls", @"slab",
           @"partition", @"facade", @"structure", @"structural", @"geometry",
           @"wire", @"cable", @"connection", @"anchor", @"none", @"unmapped"] containsObject:category]) continue;
    NSString *key = SWYTCHOString(node[@"assetKey"]);
    bool fallback = false;
    if (![key stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].length) {
      if (!overview) continue; // do not invent individual appliance IDs
      // Compatibility with Android UniversalHouseMetadata's legacy fallback.
      key = [NSString stringWithFormat:@"equipment:%@:%lu", category, (unsigned long)index];
      fallback = true;
      ++fallbackKeys;
    }
    const size_t matches = _currentAsset->getEntitiesByName(name.UTF8String, nullptr, 0);
    if (!matches || (!overview && matches != 1)) {
      NSLog(@"SWYTCHO_OBJECT: missing or ambiguous root %@ matches=%lu", name, (unsigned long)matches);
      continue;
    }
    std::set<utils::Entity> named;
    addNamedRoots(name, named);
    SWYTCHOObjectBinding candidate{key.UTF8String, name.UTF8String, category.UTF8String, overview, fallback};
    for (const auto root : named) {
      if (roots.count(root) || roofRoots.count(root) || ambiguousRoots.count(root)) continue;
      const auto existing = _objectRoots.find(root);
      if (existing != _objectRoots.end()) {
        if (existing->second.assetKey != candidate.assetKey || existing->second.category != candidate.category) {
          _objectRoots.erase(existing);
          ambiguousRoots.insert(root);
          NSLog(@"SWYTCHO_OBJECT: conflicting metadata for root %@", name);
        }
      } else {
        _objectRoots.emplace(root, candidate);
      }
    }
  }

  const auto *meshes = _currentAsset->getRenderableEntities();
  const size_t count = _currentAsset->getRenderableEntityCount();
  for (size_t i = 0; meshes && i < count; ++i) {
    const utils::Entity mesh = meshes[i];
    int32_t ordinal = -1;
    bool roofMesh = false, equipmentMesh = false, solarMesh = false;
    utils::Entity objectRoot{}, overviewRoot{};
    bool objectResolved = false, overviewResolved = false;
    for (utils::Entity ancestor = mesh; ancestor; ) {
      // Nearest declared logical object wins; ambiguous roots block fallback.
      if (!objectResolved && (ambiguousRoots.count(ancestor) || _objectRoots.count(ancestor))) {
        objectResolved = true;
        if (!ambiguousRoots.count(ancestor)) objectRoot = ancestor;
      }
      if (!overviewResolved && equipmentRoots.count(ancestor)) {
        overviewResolved = true;
        const auto overview = _objectRoots.find(ancestor);
        if (overview != _objectRoots.end() && overview->second.overviewEquipment) overviewRoot = ancestor;
      }
      const auto root = roots.find(ancestor);
      if (ordinal < 0 && root != roots.end()) ordinal = root->second;
      roofMesh |= roofRoots.count(ancestor) != 0;
      equipmentMesh |= equipmentRoots.count(ancestor) != 0;
      solarMesh |= solarRoots.count(ancestor) != 0;
      const auto instance = tm.getInstance(ancestor);
      if (!instance.isValid()) break;
      ancestor = tm.getParent(instance);
    }
    if (equipmentMesh) _equipmentMeshes.insert(mesh);
    if (overviewRoot && !roofRoots.count(overviewRoot)) _meshOverviewRoot.emplace(mesh, overviewRoot);
    if (objectRoot && !roofRoots.count(objectRoot)) {
      const auto &object = _objectRoots.at(objectRoot);
      if (object.overviewEquipment || (ordinal >= 0 && !roofMesh && !solarMesh)) {
        _meshObjectRoot.emplace(mesh, objectRoot);
      }
    }
    if (ordinal < 0 || roofMesh || solarMesh) continue;
    auto &binding = _floors.at(ordinal);
    binding.meshes.push_back(mesh);
    _meshFloor.emplace(mesh, ordinal);
    const auto ri = rm.getInstance(mesh);
    const auto ti = tm.getInstance(mesh);
    if (!ri.isValid() || !ti.isValid()) continue;
    const auto box = rigidTransform(rm.getAxisAlignedBoundingBox(ri), tm.getWorldTransform(ti));
    if (!SWYTCHOFiniteBounds(box)) continue;
    if (binding.hasBounds) binding.worldBounds.unionSelf(box);
    else { binding.worldBounds = box; binding.hasBounds = true; }
  }
  NSLog(@"SWYTCHO_OBJECT: model=%@ roots=%lu renderables=%lu legacyFallbackKeys=%lu ambiguousRoots=%lu",
        SWYTCHOString(_loadedModelPackInfo[@"modelId"]), (unsigned long)_objectRoots.size(),
        (unsigned long)_meshObjectRoot.size(), (unsigned long)fallbackKeys, (unsigned long)ambiguousRoots.size());
  size_t readyCount = 0;
  for (const auto &item : _floors) {
    const auto &floor = item.second;
    if (floor.hasBounds && !floor.meshes.empty() && SWYTCHOFiniteBounds(floor.worldBounds)) ++readyCount;
    NSLog(@"SWYTCHO_FLOOR: ordinal=%d id=%s meshes=%lu bounds=%d", item.first,
          floor.id.c_str(), (unsigned long)floor.meshes.size(), floor.hasBounds);
  }
  NSLog(@"SWYTCHO_FLOOR: mapped=%lu/%lu renderables=%lu", (unsigned long)readyCount,
        (unsigned long)declared.count, (unsigned long)_meshFloor.size());
}

- (void)resetFloorBindings {
  ++_pickEpoch;
  _floorCameraAnimating = false;
  [self pauseOverviewOrbit];
  _openFloor = -1;
  _floors.clear();
  _meshFloor.clear();
  _equipmentMeshes.clear();
  _objectRoots.clear();
  _meshObjectRoot.clear();
  _meshOverviewRoot.clear();
  // On unload the entire asset is removed/destroyed; never re-add stale handles.
  _hiddenFloorMeshes.clear();
  [_floorSelector removeFromSuperview];
  _floorSelector = nil;
}

// Same functional floor selector as Android. This is also the fallback for
// floors whose visible exterior is occluded by another mesh or a roof.
- (void)createFloorSelector {
  [_floorSelector removeFromSuperview];
  _floorSelector = nil;
  bool any = false;
  for (const auto &item : _floors) {
    if (item.second.hasBounds && !item.second.meshes.empty() &&
        SWYTCHOFiniteBounds(item.second.worldBounds)) { any = true; break; }
  }
  if (!any) return;
  _floorSelector = [[UIScrollView alloc] initWithFrame:CGRectZero];
  _floorSelector.backgroundColor = [UIColor colorWithRed:0.07 green:0.15 blue:0.13 alpha:0.92];
  _floorSelector.showsHorizontalScrollIndicator = NO;
  _floorSelector.alwaysBounceHorizontal = NO;
  _floorSelector.accessibilityIdentifier = @"swytcho.floorSelector";
  CGFloat x = 8;
  auto addButton = [&](NSString *label, int32_t ordinal) {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    [button setTitle:label forState:UIControlStateNormal];
    [button setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:12 weight:UIFontWeightSemibold];
    button.tag = static_cast<NSInteger>(ordinal) + 1;
    button.accessibilityLabel = ordinal < 0 ? @"Show complete building" :
        [NSString stringWithFormat:@"Open %@", label];
    button.layer.cornerRadius = 7;
    [button addTarget:self action:@selector(handleFloorButton:) forControlEvents:UIControlEventTouchUpInside];
    const CGFloat width = std::max<CGFloat>(52, [button sizeThatFits:CGSizeMake(300, 34)].width + 20);
    button.frame = CGRectMake(x, 4, width, 34);
    x += width + 6;
    [_floorSelector addSubview:button];
  };
  addButton(@"ALL", -1);
  for (const auto &item : _floors) {
    if (!item.second.hasBounds || item.second.meshes.empty() ||
        !SWYTCHOFiniteBounds(item.second.worldBounds)) continue;
    NSString *label = [NSString stringWithUTF8String:item.second.label.c_str()];
    addButton(label ?: [NSString stringWithFormat:@"Floor %d", item.first], item.first);
  }
  _floorSelector.contentSize = CGSizeMake(x + 2, 42);
  [self addSubview:_floorSelector];
  [self updateFloorSelector];
  [self setNeedsLayout];
}

- (void)handleFloorButton:(UIButton *)button {
  if (!_eventEmitter || button.superview != _floorSelector || !_modelInScene) return;
  const int32_t ordinal = static_cast<int32_t>(button.tag - 1);
  if ([self applySelectedFloor:ordinal]) [self emitFloorSelected:ordinal];
}

- (void)updateFloorSelector {
  for (UIView *child in _floorSelector.subviews) {
    if (![child isKindOfClass:[UIButton class]]) continue;
    UIButton *button = (UIButton *)child;
    const bool selected = button.tag == static_cast<NSInteger>(_openFloor) + 1;
    button.backgroundColor = selected ? [UIColor colorWithRed:0.20 green:0.49 blue:0.34 alpha:1] :
        [UIColor colorWithRed:0.15 green:0.26 blue:0.22 alpha:1];
    button.accessibilityTraits = UIAccessibilityTraitButton |
        (selected ? UIAccessibilityTraitSelected : UIAccessibilityTraitNone);
  }
}

- (void)emitFloorSelected:(int32_t)floor {
  if (!_eventEmitter) return;
  const auto emitter = std::static_pointer_cast<const SWYTCHONativeHouseEventEmitter>(_eventEmitter);
  SWYTCHONativeHouseEventEmitter::OnFloorSelected event{};
  event.floor = floor;
  emitter->onFloorSelected(event);
}

- (BOOL)applySelectedFloor:(int32_t)floor {
  if (!_modelInScene || !_currentAsset || !_scene || !_camera) return NO;
  if (floor == _openFloor && (floor >= 0 || _floorCameraAnimating)) return YES;
  if (floor < -1) return NO;
  const auto target = _floors.find(floor);
  if (floor >= 0 && (target == _floors.end() || target->second.meshes.empty() ||
      !target->second.hasBounds || !SWYTCHOFiniteBounds(target->second.worldBounds))) {
    NSLog(@"SWYTCHO_FLOOR: unavailable ordinal=%d", floor);
    return NO;
  }

  SWYTCHOCameraPose from{_modelCenterX, _modelCenterY, _modelCenterZ,
      _modelCameraDistance, _orbitYaw, _orbitPitch, _zoomFactor};
  SWYTCHOCameraPose to = _overviewPose;
  if (floor >= 0) {
    // Actual world-space mesh bounds, not a building-wide Y-band estimate.
    const auto &box = target->second.worldBounds;
    const double radius = std::max(0.01, std::hypot(std::hypot(double(box.halfExtent.x),
        double(box.halfExtent.y)), double(box.halfExtent.z)));
    const CGSize size = [self renderDrawableSize];
    const double aspect = size.height > 0 ? size.width / size.height : 1.0;
    const double halfFov = 45.0 * 3.141592653589793 / 360.0;
    const double limited = std::min(halfFov, std::atan(std::tan(halfFov) * aspect));
    const double distance = radius / std::sin(std::max(0.1, limited)) * 1.2;
    if (!std::isfinite(distance) || distance <= 0) return NO;
    to = {box.center.x, box.center.y, box.center.z, distance, 0.0,
          1.5707963267948966, 1.0};
  } else {
    // ALL and Back always target the original, front-facing asset pose.
    _cameraMode = "front";
  }

  ++_pickEpoch;
  [self pauseOverviewOrbit];
  // Restore previous visibility before applying a new isolation. No transforms
  // or source assets are mutated; remove/add only renderable entities.
  for (const auto entity : _hiddenFloorMeshes) _scene->addEntity(entity);
  _hiddenFloorMeshes.clear();
  if (floor >= 0) {
    const auto *meshes = _currentAsset->getRenderableEntities();
    const size_t count = _currentAsset->getRenderableEntityCount();
    for (size_t i = 0; meshes && i < count; ++i) {
      const auto found = _meshFloor.find(meshes[i]);
      if (found != _meshFloor.end() && found->second == floor) continue;
      _scene->remove(meshes[i]);
      _hiddenFloorMeshes.push_back(meshes[i]);
    }
    NSLog(@"SWYTCHO_FLOOR: opening ordinal=%d label=%s visible=%lu hidden=%lu", floor,
          target->second.label.c_str(), (unsigned long)target->second.meshes.size(),
          (unsigned long)_hiddenFloorMeshes.size());
  } else {
    NSLog(@"SWYTCHO_FLOOR: restoring building");
  }
  _openFloor = floor;
  // Floor restoration can re-add old phase meshes. Reconcile before drawing.
  [self applyCableVisibility];
  [self updateFloorSelector];
  _floorCameraFrom = from;
  _floorCameraTo = to;
  _floorCameraStart = CACurrentMediaTime();
  _floorCameraAnimating = true;
  return YES;
}

- (void)advanceFloorCamera {
  if (!_floorCameraAnimating || !_camera) return;
  const double t = std::max(0.0, std::min(1.0, (CACurrentMediaTime() - _floorCameraStart) / 0.45));
  const double eased = t * t * (3.0 - 2.0 * t);
  auto mix = [eased](double a, double b) { return a + (b - a) * eased; };
  const auto &a = _floorCameraFrom;
  const auto &b = _floorCameraTo;
  _modelCenterX = mix(a.x, b.x);
  _modelCenterY = mix(a.y, b.y);
  _modelCenterZ = mix(a.z, b.z);
  _orbitYaw = a.yaw + std::remainder(b.yaw - a.yaw, 6.283185307179586) * eased;
  _orbitPitch = mix(a.pitch, b.pitch);
  _modelCameraDistance = mix(a.distance * a.zoom, b.distance * b.zoom);
  _zoomFactor = 1.0;
  if (t >= 1.0) {
    _modelCameraDistance = b.distance;
    _orbitYaw = b.yaw;
    _zoomFactor = b.zoom;
    _floorCameraAnimating = false;
    [self pauseOverviewOrbit];
    NSLog(@"SWYTCHO_FLOOR: %@ ordinal=%d", _openFloor >= 0 ? @"opened" : @"restored", _openFloor);
  }
  [self applyModelCamera];
}

- (void)loadSelectedModelPack {

  // Ignore responses from older model selections.
  const uint64_t requestVersion = ++_modelRequestVersion;

  _loadedModelPackInfo = nil;
  [self unloadCurrentModel];
  _statusLabel.hidden = NO;

  if (_modelPath.empty()) {
    _statusLabel.text = @"No ModelPack selected";
    return;
  }

  NSString *modelURL = [NSString stringWithUTF8String:_modelPath.c_str()];

  if (!modelURL) {
    _statusLabel.text = @"Invalid ModelPack URL";
    return;
  }

  _statusLabel.text = @"Downloading SWYTCHO ModelPack...";

  __weak SWYTCHONativeHouseComponentView *weakSelf = self;

  [SWYTCHOModelPackBridge
      loadModelPackWithPath:modelURL
      completion:^(NSDictionary *info, NSError *error) {

        __strong SWYTCHONativeHouseComponentView *strongSelf = weakSelf;

        if (!strongSelf ||
            requestVersion != strongSelf->_modelRequestVersion) {
          return;
        }

        if (error) {
          NSLog(@"SWYTCHO_MODELPACK: %@", error.localizedDescription);

          strongSelf->_statusLabel.text =
              @"ModelPack download or validation failed";
          return;
        }

        NSString *geometryPath = info[@"geometryPath"];

        if (![geometryPath isKindOfClass:[NSString class]] ||
            ![[NSFileManager defaultManager]
                fileExistsAtPath:geometryPath]) {

          strongSelf->_statusLabel.text =
              @"ModelPack geometry missing";
          return;
        }

        strongSelf->_loadedModelPackInfo = info;


        if (![strongSelf loadGLBAtPath:geometryPath]) {
          strongSelf->_statusLabel.text =
              @"Unable to load building geometry";
          return;
        }


        NSString *modelID = info[@"modelId"];

        NSLog(@"SWYTCHO_MODELPACK: Ready %@", modelID);
        NSLog(@"SWYTCHO_MODELPACK: Geometry %@", geometryPath);

        // loadGLBAtPath sets the loading message, and drawInMTKView hides
        // it only after all geometry and textures are ready.
      }];
}


- (void)updateProps:(Props::Shared const &)props
           oldProps:(Props::Shared const &)oldProps {

  const auto &newProps =
      *std::static_pointer_cast<const SWYTCHONativeHouseProps>(props);

  const std::string previousModelPath = _modelPath;
  _modelPath = newProps.modelPath;
  const bool cameraChanged = _cameraMode != newProps.cameraMode;
  _cameraMode = newProps.cameraMode;
  if (_flowStateJson != newProps.flowStateJson) {
    _flowStateJson = newProps.flowStateJson;
    if (_modelPath == previousModelPath && _modelInScene) [self updateElectricalFlow];
    else NSLog(@"SWYTCHO_ENGINE: flow state queued bytes=%lu", (unsigned long)_flowStateJson.size());
  }
  const bool floorChanged = _selectedFloor != newProps.selectedFloor;
  _selectedFloor = newProps.selectedFloor;
  const bool resetRequested = _cameraResetKey != newProps.cameraResetKey;
  _cameraResetKey = newProps.cameraResetKey;

  if (_modelPath != previousModelPath) {
    if (_diagnosticStage >= 3) {
      if (_submittedWarmupFrames >= kSWYTCHOWarmupFrames) {
        NSLog(@"SWYTCHO_DIAG: ModelPack request started");
        [self loadSelectedModelPack];
      } else {
        _statusLabel.text = @"Starting 3D engine...";
        NSLog(@"SWYTCHO_DIAG: ModelPack deferred until warmup");
      }
    } else {
      NSLog(@"SWYTCHO_DIAG: ModelPack request suppressed for stage %d",
            _diagnosticStage);
    }
  }

  if (_modelPath == previousModelPath && resetRequested && _modelInScene) {
    [self applySelectedFloor:-1];
  } else if (_modelPath == previousModelPath && floorChanged && _modelInScene) {
    if (![self applySelectedFloor:_selectedFloor]) {
      [self emitFloorSelected:_openFloor];
    }
  }
  if (cameraChanged && _openFloor < 0 && !_floorCameraAnimating) {
    [self resetModelOrbit];
    [self applyModelCamera];
    NSLog(@"SWYTCHO_INTERACTION: camera mode=%s", _cameraMode.c_str());
  }
  [super updateProps:props oldProps:oldProps];
}

- (void)dealloc {
  NSNotificationCenter *activityCenter = [NSNotificationCenter defaultCenter];
  [activityCenter removeObserver:self name:UIApplicationWillResignActiveNotification object:nil];
  [activityCenter removeObserver:self name:UIApplicationDidBecomeActiveNotification object:nil];
  ++_modelRequestVersion; // Reject callbacks that complete during teardown.
  _metalView.delegate = nil;
  _metalView.paused = YES;
#if TARGET_OS_SIMULATOR
  [_glDisplayLink invalidate];
  _glDisplayLink = nil;
#endif

  [self unloadCurrentModel];

  if (_resourceLoader) {
    delete _resourceLoader;
    _resourceLoader = nullptr;
  }

  if (_textureDecoder) {
    delete _textureDecoder;
    _textureDecoder = nullptr;
  }

  if (_assetLoader) {
    filament::gltfio::AssetLoader::destroy(&_assetLoader);
  }
  _nodeNames.reset();

  if (_materialProvider) {
    _materialProvider->destroyMaterials();
    delete _materialProvider;
    _materialProvider = nullptr;
  }

  if (_engine && _hasSun) {
    if (_scene) {
      _scene->remove(_sunEntity);
    }
    _engine->destroy(_sunEntity);
    utils::EntityManager::get().destroy(_sunEntity);
    _hasSun = false;
  }


  if (_engine) {
    if (_filamentView) {
      _engine->destroy(_filamentView);
    }

    if (_camera) {
      _engine->destroyCameraComponent(_cameraEntity);
      utils::EntityManager::get().destroy(_cameraEntity);
    }

    if (_scene) {
      _engine->destroy(_scene);
    }

    if (_renderer) {
      _engine->destroy(_renderer);
    }

    if (_swapChain) {
      _engine->destroy(_swapChain);
    }

    filament::Engine::destroy(&_engine);
  }
}

@end
