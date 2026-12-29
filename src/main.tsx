import './make-preview-keyboard'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from "./app/App"
import { AuthProvider } from './app/context/AuthContext'
import './styles/index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>,
)
