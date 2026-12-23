import React, { useState } from 'react';
import { Lock, ShieldCheck, ArrowRight, Radio } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api.ts';
import type { AuthStateResponse, UserRole } from '../types.ts';

interface AuthGateProps {
  authState: AuthStateResponse;
  onAuthenticated: (session: { username: string; fullName: string; role: UserRole }) => void;
}

export function AuthGate({ authState, onAuthenticated }: AuthGateProps) {
  const [username, setUsername] = useState('admin');
  const [fullName, setFullName] = useState('Administrator Utama');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSetup = authState.requiresSetup;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSetup && password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isSetup ? '/api/auth/setup' : '/api/auth/login';
      const payload = isSetup
        ? { username: username.trim().toLowerCase(), fullName: fullName.trim(), password }
        : { username: username.trim().toLowerCase(), password };
      const data = await apiRequest<{
        token: string;
        username: string;
        fullName: string;
        role: UserRole;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(data.token);
      onAuthenticated({
        username: data.username,
        fullName: data.fullName,
        role: data.role,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autentikasi gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
            <Radio className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">tracer_fiber_cut</h1>
            <p className="text-xs text-slate-500">Sistem GIS Pelacakan Fiber Optik &amp; OTDR Multi-Segmen</p>
          </div>
        </div>

        <div className="mb-6 pb-5 border-b border-slate-100">
          <h2 className="text-base font-semibold text-slate-900 mb-1">
            {isSetup ? 'Inisialisasi Akun Admin Pertama' : 'Login Sistem'}
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            {isSetup
              ? 'Buat akun Administrator utama terlebih dahulu. Setelah masuk, Anda dapat mendaftarkan akun teknisi melalui menu Pengguna.'
              : 'Masuk dengan akun Admin atau Teknis yang telah didaftarkan untuk membuka peta GIS OpenStreetMap.'}
          </p>
        </div>

        {error && (
          <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="tfc-user" className="block text-xs font-medium text-slate-700 mb-1.5">
              Username
            </label>
            <input
              id="tfc-user"
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              placeholder="admin"
            />
          </div>

          {isSetup && (
            <div>
              <label htmlFor="tfc-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                Nama Lengkap Admin
              </label>
              <input
                id="tfc-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                placeholder="Administrator Utama"
              />
            </div>
          )}

          <div>
            <label htmlFor="tfc-pass" className="block text-xs font-medium text-slate-700 mb-1.5">
              Password
            </label>
            <input
              id="tfc-pass"
              type="password"
              required
              minLength={isSetup ? 6 : 1}
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              placeholder={isSetup ? 'Minimal 6 karakter' : 'Masukkan password'}
            />
          </div>

          {isSetup && (
            <div>
              <label htmlFor="tfc-pass-confirm" className="block text-xs font-medium text-slate-700 mb-1.5">
                Konfirmasi Password
              </label>
              <input
                id="tfc-pass-confirm"
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                placeholder="Ulangi password"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-2 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            {isSetup ? <ShieldCheck className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            <span>{submitting ? 'Memverifikasi...' : isSetup ? 'Simpan Admin & Buka Peta GIS' : 'Masuk ke Peta GIS'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>RBAC: Admin &amp; Teknis</span>
          <span aria-hidden="true">·</span>
          <span>Target: Raspberry Pi 3 &amp; MySQL</span>
        </div>
      </div>
    </div>
  );
}
