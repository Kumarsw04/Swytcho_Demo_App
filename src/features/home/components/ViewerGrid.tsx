import React, {memo} from 'react';
import {StyleSheet, View} from 'react-native';
import Svg, {Defs, Path, RadialGradient, Stop} from 'react-native-svg';

// Screen-space drafting grid. One static, pointer-transparent path. Fade out
// over the centre of the model and leave the native floor controls uncovered.
function gridPath(step:number) {
  let path='';
  for(let x=0;x<=400;x+=step)path+='M'+x+' 0v320';
  for(let y=0;y<=320;y+=step)path+='M0 '+y+'h400';
  return path;
}
const fine=gridPath(20),major=gridPath(100);
export default memo(function ViewerGrid(){
  return (
    <View pointerEvents="none" accessible={false} style={[StyleSheet.absoluteFill,{bottom:34}]}>
      <Svg width="100%" height="100%" viewBox="0 0 400 320" preserveAspectRatio="none">
        <Defs>
          <RadialGradient id="viewerFade" cx="50%" cy="50%" rx="58%" ry="61%">
            <Stop offset="0" stopColor="#397067" stopOpacity={0}/>
            <Stop offset="0.46" stopColor="#397067" stopOpacity={0}/>
            <Stop offset="1" stopColor="#397067" stopOpacity={0.23}/>
          </RadialGradient>
        </Defs>
        <Path d={fine} stroke="url(#viewerFade)" strokeWidth={0.7} fill="none"/>
        <Path d={major} stroke="url(#viewerFade)" strokeWidth={0.95} fill="none"/>
      </Svg>
    </View>
  );
});
