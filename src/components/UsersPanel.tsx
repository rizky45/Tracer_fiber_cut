import React, { useEffect, useState } from 'react';
import { KeyRound, Trash2, UserPlus, Check, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { AppUserPublic, UserRole } from '../types.ts';

interface UsersPanelProps {
  currentUsername: string | null;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

export function UsersPanel({ currentUsername, onNotify }: UsersPanelProps) {
  const [users, setUsers] = useState<AppUserPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create form
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('teknis');
  const [submitting, setSubmitting] = useState(false);

  // Inline password reset
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const loadUsers = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiRequest<AppUserPublic[]>('/api/users');
      setUsers(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar pengguna.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const created = await apiRequest<AppUserPublic>('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim().toLowerCase(),
          fullName: fullName.trim(),
          password,
          role,
        }),
      });
      setUsername('');
      setFullName('');
      setPassword('');
      setRole('teknis');
      onNotify('ok', `Akun "${created.username}" (${created.role === 'admin' ? 'Admin' : 'Teknis'}) berhasil didaftarkan.`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mendaftarkan akun.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (u: AppUserPublic) => {
    try {
      await apiRequest<AppUserPublic>(`/api/users/${u.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      onNotify('ok', `Status akun ${u.username} diubah menjadi ${!u.isActive ? 'Aktif' : 'Nonaktif'}.`);
      await loadUsers();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal mengubah status akun.');
    }
  };

  const handleChangeRole = async (u: AppUserPublic, nextRole: UserRole) => {
    try {
      await apiRequest<AppUserPublic>(`/api/users/${u.id}`, {
        method: 'PUT',
        body: JSON.stringify({ role: nextRole }),
      });
      onNotify('ok', `Role ${u.username} diubah menjadi ${nextRole === 'admin' ? 'Admin' : 'Teknis'}.`);
      await loadUsers();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal mengubah role akun.');
    }
  };

  const handleResetPassword = async (userId: string) => {
    if (newPassword.length < 6) {
      onNotify('err', 'Password baru minimal 6 karakter.');
      return;
    }
    try {
      await apiRequest<AppUserPublic>(`/api/users/${userId}`, {
        method: 'PUT',
        body: JSON.stringify({ password: newPassword }),
      });
      setResetUserId(null);
      setNewPassword('');
      onNotify('ok', 'Password berhasil diperbarui.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal mereset password.');
    }
  };

  const handleDelete = async (u: AppUserPublic) => {
    try {
      await apiRequest(`/api/users/${u.id}`, { method: 'DELETE' });
      onNotify('ok', `Akun "${u.username}" dihapus.`);
      await loadUsers();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menghapus akun.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 space-y-6">
      <div className="pb-5 border-b border-slate-200">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Manajemen Pengguna &amp; Hak Akses
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Daftarkan akun login untuk administrator maupun teknisi lapangan. Pengguna dengan role <strong>Teknis</strong> hanya melihat Peta GIS, Segmen &amp; Rute, Analitik Core, dan Rekap Harian (tanpa menu Pengguna &amp; Blueprint RPi3).
        </p>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Registration Form */}
      <form
        onSubmit={handleCreate}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <UserPlus className="w-4 h-4 text-teal-700" />
          <span>Daftarkan Akun Login Baru</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label htmlFor="usr-username" className="block text-xs font-medium text-slate-700 mb-1">
              Username
            </label>
            <input
              id="usr-username"
              type="text"
              required
              minLength={3}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="mis. teknisi.raka"
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          <div>
            <label htmlFor="usr-fullname" className="block text-xs font-medium text-slate-700 mb-1">
              Nama Lengkap
            </label>
            <input
              id="usr-fullname"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="mis. Raka Pratama"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          <div>
            <label htmlFor="usr-password" className="block text-xs font-medium text-slate-700 mb-1">
              Password Awal
            </label>
            <input
              id="usr-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimal 6 karakter"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
          </div>

          <div>
            <label htmlFor="usr-role" className="block text-xs font-medium text-slate-700 mb-1">
              Role Akses
            </label>
            <select
              id="usr-role"
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            >
              <option value="teknis">Teknis (Operator Lapangan)</option>
              <option value="admin">Admin (Akses Penuh)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="text-xs text-slate-500">
            {role === 'teknis'
              ? 'Menu tersembunyi untuk Teknis: Pengguna · Blueprint RPi3'
              : 'Admin memiliki akses penuh termasuk manajemen pengguna & Blueprint RPi3.'}
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            {submitting ? 'Menyimpan...' : 'Daftarkan Akun'}
          </button>
        </div>
      </form>

      {/* Users Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-4 py-3">Username</th>
                <th className="px-4 py-3">Nama Lengkap</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Login Terakhir</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                    Memuat data pengguna...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                    Belum ada pengguna terdaftar pada sesi ini.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const isSelf = currentUsername?.toLowerCase() === u.username.toLowerCase();
                  return (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {u.username}
                        {isSelf && <span className="ml-2 text-slate-400 font-sans font-normal">(Anda)</span>}
                      </td>
                      <td className="px-4 py-3 text-slate-800">{u.fullName}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <select
                          value={u.role}
                          onChange={(e) => handleChangeRole(u, e.target.value as UserRole)}
                          className="px-2 py-1 text-xs font-medium border border-slate-300 rounded bg-white"
                        >
                          <option value="teknis">Teknis</option>
                          <option value="admin">Admin</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(u)}
                          className={`font-medium cursor-pointer hover:underline ${
                            u.isActive ? 'text-teal-700' : 'text-slate-500'
                          }`}
                        >
                          {u.isActive ? 'Aktif' : 'Nonaktif'}
                        </button>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {u.lastLoginAt ? u.lastLoginAt.slice(0, 16).replace('T', ' ') : 'Belum pernah'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {resetUserId === u.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              type="password"
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="Password baru"
                              className="w-32 px-2 py-1 text-xs border border-slate-300 rounded"
                            />
                            <button
                              type="button"
                              onClick={() => handleResetPassword(u.id)}
                              className="p-1 text-teal-700 hover:bg-teal-50 rounded cursor-pointer"
                              title="Simpan password baru"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetUserId(null);
                                setNewPassword('');
                              }}
                              className="p-1 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
                              title="Batal"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setResetUserId(u.id);
                                setNewPassword('');
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-teal-700 cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              Reset Password
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => handleDelete(u)}
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                                title="Hapus pengguna"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Role Matrix Comparison */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">Matriks Hak Akses Menu</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-medium">Menu</th>
                <th className="py-2 px-4 font-medium">Admin</th>
                <th className="py-2 px-4 font-medium">Teknis</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              <tr>
                <td className="py-2 pr-4">Peta GIS &amp; Lacak Fiber Cut (OTDR)</td>
                <td className="py-2 px-4 text-teal-700 font-medium">Tampil &amp; Akses Penuh</td>
                <td className="py-2 px-4 text-teal-700 font-medium">Tampil &amp; Akses Penuh</td>
              </tr>
              <tr>
                <td className="py-2 pr-4">Segmen, Rute &amp; Upload KMZ/KML</td>
                <td className="py-2 px-4 text-teal-700 font-medium">Tampil &amp; Akses Penuh</td>
                <td className="py-2 px-4 text-teal-700 font-medium">Tampil &amp; Akses Penuh</td>
              </tr>
              <tr>
                <td className="py-2 pr-4">Analitik &amp; Pendataan Core Backbone</td>
                <td className="py-2 px-4 text-teal-700 font-medium">Tampil &amp; Akses Penuh</td>
                <td className="py-2 px-4 text-teal-700 font-medium">Tampil &amp; Akses Penuh</td>
              </tr>
              <tr>
                <td className="py-2 pr-4">Rekapitulasi Pemeliharaan Harian</td>
                <td className="py-2 px-4 text-teal-700 font-medium">Tampil &amp; Akses Penuh</td>
                <td className="py-2 px-4 text-teal-700 font-medium">Tampil &amp; Akses Penuh</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-medium text-slate-900">Manajemen Pengguna</td>
                <td className="py-2 px-4 text-teal-700 font-medium">Tampil &amp; Kelola Akun</td>
                <td className="py-2 px-4 text-slate-400">Disembunyikan (HTTP 403 di API)</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-medium text-slate-900">Blueprint RPi3 &amp; Skema MySQL</td>
                <td className="py-2 px-4 text-teal-700 font-medium">Tampil &amp; Unduh</td>
                <td className="py-2 px-4 text-slate-400">Disembunyikan</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
