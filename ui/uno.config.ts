import presetHaloDesignTokens from '@halo-dev/design-tokens/unocss'
import { defineConfig, presetWind3 } from 'unocss'

const pluginLayer = 'halo-plugins.obsidian-core'

// Halo 2.28 owns resets and theme variables. Plugin utilities must stay in
// the plugin's own cascade sublayers and follow Halo's data-theme contract.
export default defineConfig({
  presets: [
    presetWind3({
      variablePrefix: 'obsidian-core-',
      dark: { dark: '[data-theme="dark"]' },
      preflight: false,
    }),
    presetHaloDesignTokens(),
  ],
  outputToCssLayers: {
    cssLayerName: (layer) => (layer === 'default' ? pluginLayer : `${pluginLayer}.${layer}`),
  },
})
