const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');

const defaultConfig = getDefaultConfig(__dirname);

const config = {
  resolver: {
    assetExts: [...new Set([...(defaultConfig.resolver?.assetExts || []), 'glb'])],
  },
};

module.exports = mergeConfig(defaultConfig, config);
