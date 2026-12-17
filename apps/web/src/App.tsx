import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { loadSession, currentSession } from './api';
import { startAutoSync } from './sync';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { Home } from './pages/Home';
import { Farmers } from './pages/Farmers';
import { FarmerDetail } from './pages/FarmerDetail';
import { PlotCapture } from './pages/PlotCapture';
import { PlotDetail } from './pages/PlotDetail';
import { Plots } from './pages/Plots';
import { Maps } from './pages/Maps';
import { SyncPage } from './pages/SyncPage';
import { Checks } from './pages/coop/Checks';
import { Legality } from './pages/coop/Legality';
import { Lots } from './pages/coop/Lots';
import { LotDetail } from './pages/coop/LotDetail';
import { Dds } from './pages/coop/Dds';
import { Imports } from './pages/coop/Imports';
import { Farm } from './pages/coop/Farm';
import { Admin } from './pages/coop/Admin';
import { PublicLot } from './pages/PublicLot';
import { useLocale } from './i18n';

export function App() {
  useLocale();
  const [ready, setReady] = useState(false);
  const [authed, setAuthed] = useState(false);
  useEffect(() => { void loadSession().then((s) => { setAuthed(Boolean(s)); setReady(true); if (s) startAutoSync(); }); }, []);
  if (!ready) return null;
  const onLogin = () => { setAuthed(Boolean(currentSession())); startAutoSync(); };
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/p/:token" element={<PublicLot />} />
        {!authed ? (
          <Route path="*" element={<Login onLogin={onLogin} />} />
        ) : (
          <Route element={<Layout onLogout={() => setAuthed(false)} />}>
            <Route index element={<Home />} />
            <Route path="farmers" element={<Farmers />} />
            <Route path="farmers/:id" element={<FarmerDetail />} />
            <Route path="plots" element={<Plots />} />
            <Route path="plots/new" element={<PlotCapture />} />
            <Route path="plots/:id" element={<PlotDetail />} />
            <Route path="plots/:id/edit" element={<PlotCapture />} />
            <Route path="maps" element={<Maps />} />
            <Route path="sync" element={<SyncPage />} />
            <Route path="checks" element={<Checks />} />
            <Route path="legality" element={<Legality />} />
            <Route path="lots" element={<Lots />} />
            <Route path="lots/:id" element={<LotDetail />} />
            <Route path="dds" element={<Dds />} />
            <Route path="imports" element={<Imports />} />
            <Route path="farm" element={<Farm />} />
            <Route path="admin" element={<Admin />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Route>
        )}
      </Routes>
    </BrowserRouter>
  );
}
