#import "SWYTCHONativeHouseComponentView.h"

#import <MetalKit/MetalKit.h>
#import <TargetConditionals.h>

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

#include <utils/Entity.h>
#include <utils/EntityManager.h>

#include <memory>
#include <string>
#include <algorithm>
#include <cstdint>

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

// Narrow Objective-C interface to the Swift @objc bridge.
// Avoid importing the app-wide generated -Swift.h here: it also exposes
// SceneDelegate, whose React Native Swift superclass is not in this TU.
@interface SWYTCHOModelPackBridge : NSObject
+ (void)loadModelPackWithPath:(NSString *)path
                   completion:(void (^)(NSDictionary * _Nullable info,
                                        NSError * _Nullable error))completion;
@end

@interface SWYTCHONativeHouseComponentView ()
    <RCTSWYTCHONativeHouseViewProtocol, MTKViewDelegate>
- (void)updateRenderingState;
- (void)loadSelectedModelPack;
- (void)emitLoadedModelPack;
- (void)applyModelCamera;
@end

@implementation SWYTCHONativeHouseComponentView {
  MTKView *_metalView;
  UILabel *_statusLabel;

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
  double _modelCenterX;
  double _modelCenterY;
  double _modelCenterZ;
  double _modelCameraDistance;


  std::string _modelPath;
  std::string _cameraMode;
  std::string _flowStateJson;
  int32_t _selectedFloor;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      SWYTCHONativeHouseComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if ((self = [super initWithFrame:frame])) {
    _props = std::make_shared<const SWYTCHONativeHouseProps>();
    _selectedFloor = -1;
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
    _modelCameraDistance = 0.0;
    NSLog(@"SWYTCHO_DIAG: stage=%d", _diagnosticStage);

    self.backgroundColor =
        [UIColor colorWithRed:0.04 green:0.07 blue:0.10 alpha:1.0];

    id<MTLDevice> device = _diagnosticStage >= 1
        ? MTLCreateSystemDefaultDevice() : nil;

    if (device) {
      _metalView = [[MTKView alloc] initWithFrame:self.bounds
                                          device:device];

      _metalView.autoresizingMask =
          UIViewAutoresizingFlexibleWidth |
          UIViewAutoresizingFlexibleHeight;

      _metalView.colorPixelFormat = MTLPixelFormatBGRA8Unorm;
      _metalView.depthStencilPixelFormat = MTLPixelFormatDepth32Float;
      _metalView.framebufferOnly = YES;
      _metalView.preferredFramesPerSecond = 30;
#if TARGET_OS_SIMULATOR
      // Only Filament owns rendering. Avoid allocating MTKView's own depth
      // attachment and keep the simulator drawable at one pixel per point.
      _metalView.depthStencilPixelFormat = MTLPixelFormatInvalid;
      _metalView.autoResizeDrawable = NO;
      _metalView.preferredFramesPerSecond = 15;
#endif
      _metalView.paused = YES;
      _metalView.enableSetNeedsDisplay = NO;

      [self addSubview:_metalView];

      _engine = filament::Engine::create(
          filament::Engine::Backend::METAL);

      if (_engine) {
        _swapChain = _engine->createSwapChain(
            (__bridge void *)_metalView.layer);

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
            _assetLoader = filament::gltfio::AssetLoader::create({
                _engine,
                _materialProvider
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

          NSLog(@"SWYTCHO_FILAMENT: Metal engine initialized");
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
        : @"SWYTCHO: Metal renderer unavailable";

    if (_diagnosticStage == 0) {
      _statusLabel.text = @"SWYTCHO diagnostic: native Metal disabled";
    } else if (_engine && _renderer && _filamentView && _scene &&
               _camera && _swapChain) {
      if (_diagnosticStage == 1) {
        _statusLabel.text = @"SWYTCHO diagnostic: initialized, frames disabled";
      } else if (_diagnosticStage == 2) {
        _statusLabel.text = @"SWYTCHO diagnostic: empty scene";
      }
    }

    [self addSubview:_statusLabel];
  }

  return self;
}

- (void)layoutSubviews {
  [super layoutSubviews];

  _metalView.frame = self.bounds;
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

  [self updateRenderingState];
}

- (void)didMoveToWindow {
  [super didMoveToWindow];
  [self updateRenderingState];
}

- (void)updateRenderingState {
  if (!_metalView) {
    return;
  }

  const CGSize size = _metalView.drawableSize;
  const bool ready = _diagnosticStage >= 2 && self.window != nil &&
      _engine && _swapChain && _renderer && _filamentView && _scene && _camera &&
      size.width >= 1 && size.height >= 1;

  if (ready) {
    [self mtkView:_metalView drawableSizeWillChange:size];
  }

  if (_metalView.paused != !ready) {
    NSLog(@"SWYTCHO_DIAG: frame loop %@ drawable=%.0fx%.0f",
          ready ? @"enabled" : @"paused", size.width, size.height);
  }
  _metalView.paused = !ready;
}

- (void)mtkView:(MTKView *)view
    drawableSizeWillChange:(CGSize)size {

  if (!_filamentView || !_camera ||
      size.width < 1 || size.height < 1) {
    return;
  }

  uint32_t width = static_cast<uint32_t>(size.width);
  uint32_t height = static_cast<uint32_t>(size.height);

  _filamentView->setViewport({0, 0, width, height});

  double aspect =
      static_cast<double>(width) / static_cast<double>(height);

  _camera->setProjection(
      45.0,
      aspect,
      _cameraNear,
      _cameraFar);
}

- (void)drawInMTKView:(MTKView *)view {
  if (_diagnosticStage < 2 || !self.window ||
      !_engine || !_renderer || !_swapChain || !_filamentView || !_scene ||
      !_camera || view.drawableSize.width < 1 || view.drawableSize.height < 1 ||
      UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
    return;
  }

  if (_modelLoading && _currentAsset && _resourceLoader) {
    _resourceLoader->asyncUpdateLoad();

    if (_resourceLoader->asyncGetLoadProgress() >= 1.0f) {
      _modelLoading = false;

      // Source data is needed by gltfio until resource loading completes.
      _currentAsset->releaseSourceData();
      _resourceLoader->evictResourceData();

      _scene->addEntities(
          _currentAsset->getEntities(),
          _currentAsset->getEntityCount()
      );

      _modelInScene = true;
      _modelEventPending = true;
      _statusLabel.hidden = YES;

      NSLog(@"SWYTCHO_FILAMENT: Building added to scene");
    }
  }


  if (!_firstFrameAttemptLogged) {
    _firstFrameAttemptLogged = true;
    NSLog(@"SWYTCHO_DIAG: first beginFrame drawable=%.0fx%.0f",
          view.drawableSize.width, view.drawableSize.height);
  }

  if (_renderer->beginFrame(_swapChain)) {
    if (!_firstFrameSubmitted) NSLog(@"SWYTCHO_DIAG: first beginFrame accepted");
    _renderer->render(_filamentView);
    if (!_firstFrameSubmitted) NSLog(@"SWYTCHO_DIAG: first render returned");
    _renderer->endFrame();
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
    if (_modelEventPending) {
      [self emitLoadedModelPack];
    }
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
  const CGSize drawable = _metalView.drawableSize;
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
  [self applyModelCamera];
  [self mtkView:_metalView drawableSizeWillChange:_metalView.drawableSize];

  _statusLabel.hidden = NO;
  _statusLabel.text = @"Loading 3D building...";

  NSLog(@"SWYTCHO_FILAMENT: GLB accepted, resources loading");

  return YES;
}


- (void)applyModelCamera {
  if (!_camera || _modelCameraDistance <= 0.0) return;
  const double x = _modelCenterX, y = _modelCenterY, z = _modelCenterZ;
  const double distance = _modelCameraDistance;
  if (_cameraMode == "top") {
    _camera->lookAt({x, y + distance, z}, {x, y, z}, {0.0, 0.0, -1.0});
  } else {
    _camera->lookAt({x, y, z + distance}, {x, y, z}, {0.0, 1.0, 0.0});
  }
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
    NSLog(@"SWYTCHO_ENGINE: flow state received bytes=%lu (native cable rendering not connected)",
          (unsigned long)_flowStateJson.size());
  }
  _selectedFloor = newProps.selectedFloor;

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

  if (cameraChanged) [self applyModelCamera];
  [super updateProps:props oldProps:oldProps];
}

- (void)dealloc {
  ++_modelRequestVersion; // Reject callbacks that complete during teardown.
  _metalView.delegate = nil;
  _metalView.paused = YES;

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
