import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import './styles.css';

registerSW({ immediate: true });
if (navigator.storage?.persist) void navigator.storage.persist(); // Offline-Daten nicht vom Browser löschen lassen

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
