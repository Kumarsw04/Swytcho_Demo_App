
import React from 'react';

import {
  createBottomTabNavigator,
} from '@react-navigation/bottom-tabs';

import type {
  RootTabParamList,
} from './navigationTypes';

import SwytchoCompactTabBar from './components/SwytchoCompactTabBar';


import TabPlaceholderScreen from '../components/common/TabPlaceholderScreen';
import GridMapScreen from '../features/gridMap/screens/GridMapScreen';
import HomeScreen from '../features/home/screens/HomeScreen';


// Create the bottom tab navigator
const Tab = createBottomTabNavigator<RootTabParamList>();

export default function BottomTabNavigator() {
  return (
    <Tab.Navigator
      initialRouteName="Home"
      backBehavior="initialRoute"
      screenOptions={{
        headerShown: false,
      }}
      tabBar={props => (
        <SwytchoCompactTabBar {...props} />
      )}>

      <Tab.Screen
        name="Home"
        component={HomeScreen}
      />
      
      <Tab.Screen
        name="GridMap"
        component={GridMapScreen}
      />

      <Tab.Screen
        name="Energy"
        component={TabPlaceholderScreen}
      />

      <Tab.Screen
        name="Facilities"
        component={TabPlaceholderScreen}
      />

      <Tab.Screen
        name="More"
        component={TabPlaceholderScreen}
      />

    </Tab.Navigator>
  );
}
