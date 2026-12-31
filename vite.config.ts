import { paraglideVitePlugin } from '@inlang/paraglide-js'
import { reactRouter } from '@react-router/dev/vite'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// The OCR engine fetches its language data by name (`<langPath>/fra.traineddata.gz`): that file keeps its name, in a
// folder named after its content so a new version is never served from a stale cache.
const KEEPS_ITS_NAME = /\.traineddata\.gz$/

// The content security policy refuses a font written into the CSS (`data:`), which is what Vite does with small files.
const IS_FONT = /\.woff2?$/

export default defineConfig({
  plugins: [
    tailwindcss(),
    paraglideVitePlugin({
      project: './app/i18n/project.inlang',
      outdir: './app/i18n/paraglide',
      // Paraglide 3 defaults the Vite plugin to virtual modules. The CLI (`build:i18n`), the tests and the
      // server code read the generated files from this folder, so the plugin writes the same physical layout.
      outputStructure: 'message-modules',
    }),
    reactRouter(),
  ],
  resolve: {
    tsconfigPaths: true,
  },
  build: {
    assetsInlineLimit: file => (IS_FONT.test(file) ? false : undefined),
    rolldownOptions: {
      output: {
        assetFileNames: asset =>
          asset.names.some(name => KEEPS_ITS_NAME.test(name))
            ? 'assets/[hash]/[name][extname]'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
})
