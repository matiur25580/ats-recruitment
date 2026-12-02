/*
 * LEARNING NOTE: Client route map and lightweight route guard. Client checks improve navigation UX; backend middleware is the security boundary.
 * Interview tip: explain the responsibility of this file and how data flows through it.
 */
import { useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Dashboard from './pages/Dashboard';
import CandidateProfile from './pages/CandidateProfile';
import AdminDashboard from './pages/AdminDashboard';
import Sessions from './pages/Sessions';
import api, { setAccessToken } from './services/api';

// Route guard: checks the saved session before rendering pages that require login.
const getStoredRole = (): string => {
  try {
    return JSON.parse(localStorage.getItem('user') || '{}')?.role || '';
  } catch {
    return '';
  }
};

const ProtectedRoute = ({ children, ready }: { children: React.ReactNode; ready: boolean }) => {
  if (!ready) return <div className="grid min-h-screen place-items-center text-sm text-slate-500">Restoring your secure session…</div>;
  const token = localStorage.getItem('token');
  const rawUser = localStorage.getItem('user');

  if (!token || !rawUser) {
    return <Navigate to="/login" replace />;
  }

  try {
    const user = JSON.parse(rawUser);
    const validRole = ['candidate', 'recruiter', 'admin'].includes(user?.role);
    if (!user?._id || !validRole) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      return <Navigate to="/login" replace />;
    }
  } catch {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
};

function App() {
  const [sessionReady, setSessionReady] = useState(false);

  useEffect(() => {
    let active = true;
    api.post('/auth/refresh')
      .then((response) => {
        if (!active) return;
        setAccessToken(response.data.token);
        localStorage.setItem('user', JSON.stringify(response.data.user));
      })
      .catch(() => {
        if (!active) return;
        setAccessToken(null);
        localStorage.removeItem('user');
      })
      .finally(() => { if (active) setSessionReady(true); });
    return () => { active = false; };
  }, []);

  return (
    <Router>
      <Toaster position="top-center" toastOptions={{ duration: 3000 }} />
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/sessions" element={<ProtectedRoute ready={sessionReady}><Sessions /></ProtectedRoute>} />
        <Route
          path="/profile"
          element={
            <ProtectedRoute ready={sessionReady}>
              <CandidateProfile />
            </ProtectedRoute>
          }
        />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute ready={sessionReady}>
              {getStoredRole() === 'admin' ? <AdminDashboard /> : <Dashboard />}
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Router>
  );
}

export default App;
