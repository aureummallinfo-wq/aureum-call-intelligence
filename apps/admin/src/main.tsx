import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import './index.css';
import { isLoggedIn } from './api';
import { Login } from './pages/Login';
import { Shell } from './Shell';
import { Dashboard } from './pages/Dashboard';
import { Calls } from './pages/Calls';
import { Employees } from './pages/Employees';
import { Teams } from './pages/Teams';
import { Devices } from './pages/Devices';
import { Contacts } from './pages/Contacts';
import { Webhooks } from './pages/Webhooks';
import { Settings } from './pages/Settings';
import { Billing } from './pages/Billing';
import { Tenants } from './pages/Tenants';
import { TeamAnalytics } from './pages/TeamAnalytics';
import { Reports } from './pages/Reports';
import { ApiKeys } from './pages/ApiKeys';
import { Transcriptions } from './pages/Transcriptions';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  return isLoggedIn() ? <>{children}</> : <Navigate to="/login" replace />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/" element={<ProtectedRoute><Shell /></ProtectedRoute>}>
          <Route index element={<Dashboard />} />
          <Route path="calls" element={<Calls />} />
          <Route path="calls/transcriptions" element={<Transcriptions />} />
          <Route path="employees" element={<Employees />} />
          <Route path="teams" element={<Teams />} />
          <Route path="contacts" element={<Contacts />} />
          <Route path="devices" element={<Devices />} />
          <Route path="team-analytics" element={<TeamAnalytics />} />
          <Route path="reports" element={<Reports />} />
          <Route path="webhooks" element={<Webhooks />} />
          <Route path="api-keys" element={<ApiKeys />} />
          <Route path="settings" element={<Settings />} />
          <Route path="billing" element={<Billing />} />
          <Route path="tenants" element={<Tenants />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
);
