import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { OnlineProvider } from './contexts/OnlineContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { MaintenanceBanner } from './components/MaintenanceBanner';
import { LoginPage } from './pages/LoginPage';

// Employee Pages
import { EmployeeHomePage } from './pages/employee/EmployeeHomePage';
import { BrilinkTransactionsPage } from './pages/employee/BrilinkTransactionsPage';
import { ProductSalesPage } from './pages/employee/ProductSalesPage';
import { InventoryPurchasesPage } from './pages/employee/InventoryPurchasesPage';
import { ExpensesPage } from './pages/employee/ExpensesPage';
import { InventoryManagementPage } from './pages/employee/InventoryManagementPage';
import { ShiftReportPage } from './pages/employee/ShiftReportPage';
import { ShiftHandoverPage } from './pages/employee/ShiftHandoverPage';
import { SurplusMinusPage } from './pages/employee/SurplusMinusPage';
import { FinalReportPage } from './pages/employee/FinalReportPage';
import { EmployeeAccountPage } from './pages/employee/EmployeeAccountPage';

// Super Admin Pages
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminEvaluationPage } from './pages/admin/AdminEvaluationPage';
import { AdminTransactionsPage } from './pages/admin/AdminTransactionsPage';
import { AdminShiftsPage } from './pages/admin/AdminShiftsPage';
import { AdminPricesStockPage } from './pages/admin/AdminPricesStockPage';
import { AdminEmployeesPage } from './pages/admin/AdminEmployeesPage';
import { AdminNotificationsPage } from './pages/admin/AdminNotificationsPage';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage';
import { AdminReportsPage } from './pages/admin/AdminReportsPage';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage';

function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm font-medium text-slate-500">
      Memuat sistem BRILink...
    </div>
  );
}

function RequireRole({
  role,
  children,
}: {
  role: 'SUPER_ADMIN' | 'EMPLOYEE';
  children: React.ReactNode;
}) {
  const { profile, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!profile) return <Navigate to="/login" replace />;
  if (profile.role !== role) {
    return <Navigate to={profile.role === 'SUPER_ADMIN' ? '/admin' : '/employee'} replace />;
  }
  return <>{children}</>;
}

function RootRedirect() {
  const { profile, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!profile) return <Navigate to="/login" replace />;
  return <Navigate to={profile.role === 'SUPER_ADMIN' ? '/admin' : '/employee'} replace />;
}

function LoginGuard() {
  const { profile, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (profile) {
    return <Navigate to={profile.role === 'SUPER_ADMIN' ? '/admin' : '/employee'} replace />;
  }
  return <LoginPage />;
}

export default function App() {
  return (
    <OnlineProvider>
      <AuthProvider>
        <MaintenanceBanner />
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<RootRedirect />} />
            <Route path="/login" element={<LoginGuard />} />

            {/* Employee Routes */}
            <Route path="/employee" element={<RequireRole role="EMPLOYEE"><EmployeeHomePage /></RequireRole>} />
            <Route path="/employee/brilink" element={<RequireRole role="EMPLOYEE"><BrilinkTransactionsPage /></RequireRole>} />
            <Route path="/employee/sales" element={<RequireRole role="EMPLOYEE"><ProductSalesPage /></RequireRole>} />
            <Route path="/employee/purchases" element={<RequireRole role="EMPLOYEE"><InventoryPurchasesPage /></RequireRole>} />
            <Route path="/employee/expenses" element={<RequireRole role="EMPLOYEE"><ExpensesPage /></RequireRole>} />
            <Route path="/employee/inventory" element={<RequireRole role="EMPLOYEE"><InventoryManagementPage /></RequireRole>} />
            <Route path="/employee/shifts" element={<RequireRole role="EMPLOYEE"><ShiftReportPage /></RequireRole>} />
            <Route path="/employee/handover" element={<RequireRole role="EMPLOYEE"><ShiftHandoverPage /></RequireRole>} />
            <Route path="/employee/surplus-minus" element={<RequireRole role="EMPLOYEE"><SurplusMinusPage /></RequireRole>} />
            <Route path="/employee/final-report" element={<RequireRole role="EMPLOYEE"><FinalReportPage /></RequireRole>} />
            <Route path="/employee/account" element={<RequireRole role="EMPLOYEE"><EmployeeAccountPage /></RequireRole>} />

            {/* Super Admin Routes */}
            <Route path="/admin" element={<RequireRole role="SUPER_ADMIN"><AdminDashboardPage /></RequireRole>} />
            <Route path="/admin/evaluation" element={<RequireRole role="SUPER_ADMIN"><AdminEvaluationPage /></RequireRole>} />
            <Route path="/admin/transactions" element={<RequireRole role="SUPER_ADMIN"><AdminTransactionsPage /></RequireRole>} />
            <Route path="/admin/shifts" element={<RequireRole role="SUPER_ADMIN"><AdminShiftsPage /></RequireRole>} />
            <Route path="/admin/prices" element={<RequireRole role="SUPER_ADMIN"><AdminPricesStockPage /></RequireRole>} />
            <Route path="/admin/employees" element={<RequireRole role="SUPER_ADMIN"><AdminEmployeesPage /></RequireRole>} />
            <Route path="/admin/notifications" element={<RequireRole role="SUPER_ADMIN"><AdminNotificationsPage /></RequireRole>} />
            <Route path="/admin/audit" element={<RequireRole role="SUPER_ADMIN"><AdminAuditLogsPage /></RequireRole>} />
            <Route path="/admin/reports" element={<RequireRole role="SUPER_ADMIN"><AdminReportsPage /></RequireRole>} />
            <Route path="/admin/settings" element={<RequireRole role="SUPER_ADMIN"><AdminSettingsPage /></RequireRole>} />

            <Route path="*" element={<RootRedirect />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </OnlineProvider>
  );
}
