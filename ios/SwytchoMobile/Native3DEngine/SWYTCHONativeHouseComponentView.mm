#import "SWYTCHONativeHouseComponentView.h"

#import <react/renderer/components/SwytchoNativeHouseSpec/ComponentDescriptors.h>
#import <react/renderer/components/SwytchoNativeHouseSpec/Props.h>
#import <react/renderer/components/SwytchoNativeHouseSpec/RCTComponentViewHelpers.h>

#include <memory>
#include <string>

using namespace facebook::react;

@interface SWYTCHONativeHouseComponentView () <RCTSWYTCHONativeHouseViewProtocol>
@end

@implementation SWYTCHONativeHouseComponentView {
  UILabel *_statusLabel;
  std::string _modelPath;
  std::string _cameraMode;
  std::string _flowStateJson;
  int32_t _selectedFloor;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<SWYTCHONativeHouseComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if ((self = [super initWithFrame:frame])) {
    _props = std::make_shared<const SWYTCHONativeHouseProps>();
    _selectedFloor = -1;

    self.backgroundColor = [UIColor colorWithRed:0.09 green:0.14 blue:0.18 alpha:1.0];
    _statusLabel = [[UILabel alloc] initWithFrame:CGRectZero];
    _statusLabel.textAlignment = NSTextAlignmentCenter;
    _statusLabel.numberOfLines = 0;
    _statusLabel.font = [UIFont systemFontOfSize:13 weight:UIFontWeightMedium];
    _statusLabel.textColor = [UIColor whiteColor];
    _statusLabel.text = @"SWYTCHO iOS native view ready\nFilament renderer not connected yet";
    [self addSubview:_statusLabel];
  }
  return self;
}

- (void)layoutSubviews {
  [super layoutSubviews];
  _statusLabel.frame = CGRectInset(self.bounds, 16, 16);
}

- (void)updateProps:(Props::Shared const &)props
           oldProps:(Props::Shared const &)oldProps {
  const auto &newProps = *std::static_pointer_cast<const SWYTCHONativeHouseProps>(props);

  // Store the same props accepted by Android. They are intentionally not
  // interpreted as rendering instructions until the iOS engine is attached.
  _modelPath = newProps.modelPath;
  _cameraMode = newProps.cameraMode;
  _flowStateJson = newProps.flowStateJson;
  _selectedFloor = newProps.selectedFloor;

  _statusLabel.text = _modelPath.empty()
      ? @"SWYTCHO iOS native view ready\nNo ModelPack selected"
      : @"SWYTCHO iOS native view ready\nModelPack prop received — renderer pending";

  [super updateProps:props oldProps:oldProps];
}

@end
