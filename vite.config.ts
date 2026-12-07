import { paraglideVitePlugin } from '@inlang/paraglide-js'
import { reactRouter } from '@react-router/dev/vite'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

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
})
