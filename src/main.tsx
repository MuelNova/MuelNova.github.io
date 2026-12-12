import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import '@fontsource-variable/quicksand'
import './index.css'
import App from './App.tsx'

const fonts = document.querySelector<HTMLLinkElement>('#site-fonts')
if (fonts) {
  const apply = () => { fonts.media = 'all' }
  if (fonts.sheet) apply()
  else fonts.addEventListener('load', apply, { once: true })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
