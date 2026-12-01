import redirects from '../../public/_redirects?raw'
import wranglerToml from '../../wrangler.toml?raw'

// Deep links such as /cards rely on this rule on Cloudflare Pages.
describe('deploy config', () => {
  it('ships an SPA fallback in public/_redirects', () => {
    expect(redirects).toMatch(/^\/\*\s+\/index\.html\s+200$/m)
  })

  it('points wrangler at the Vite output directory', () => {
    expect(wranglerToml).toMatch(/^pages_build_output_dir\s*=\s*"dist"$/m)
  })
})
