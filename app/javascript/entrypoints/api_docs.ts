import { createApiReference } from '@scalar/api-reference'
import '@scalar/api-reference/style.css'
import './api_docs.css'

createApiReference('#api-docs', {
  url: '/api/v2/openapi.json',
  servers: [{ url: `${location.origin}/api/v2` }],
  theme: 'none',
  forceDarkModeState: 'dark',
  hideDarkModeToggle: true,
  withDefaultFonts: false,
  defaultHttpClient: { targetKey: 'shell', clientKey: 'curl' },
  orderSchemaPropertiesBy: 'preserve',
  hideModels: true,
  hideClientButton: true,
  showDeveloperTools: 'never',
  telemetry: false,
  agent: { disabled: true },
  mcp: { disabled: true },
})
