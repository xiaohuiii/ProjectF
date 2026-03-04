import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Button } from './ui/button';
import { User, Mail, Lock, Save, Plus, Trash2, Edit2, Shield, Unlock } from 'lucide-react';
import { getApiBaseUrl, getAuthHeaders, getStoredUser } from '../apiConfig';

const formatRoleLabel = (role) => {
    if (!role) return 'Staff';
    const r = String(role).toLowerCase();
    if (r === 'admin') return 'Admin';
    if (r === 'staff') return 'Staff';
    // legacy roles mapped to Staff
    if (r === 'operator' || r === 'viewer') return 'Staff';
    return role;
};

const AccountSettings = () => {
    const navigate = useNavigate();
    const apiUrl = getApiBaseUrl();

    const [isUnlocked, setIsUnlocked] = useState(false);
    const [unlockPassword, setUnlockPassword] = useState('');
    const [unlockError, setUnlockError] = useState('');

    const [activeTab, setActiveTab] = useState('profile');
    const [formData, setFormData] = useState({
        username: '',
        email: '',
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
    });
    const [initialProfile, setInitialProfile] = useState(null);
    const [meUser, setMeUser] = useState(null);
    const [profileSaving, setProfileSaving] = useState(false);
    const [profileMessage, setProfileMessage] = useState('');

    const [users, setUsers] = useState([]);
    const [usersLoading, setUsersLoading] = useState(false);
    const [isUserModalOpen, setIsUserModalOpen] = useState(false);
    const [editingUser, setEditingUser] = useState(null);
    const [userForm, setUserForm] = useState({ username: '', email: '', role: 'staff', password: '' });
    const [userSaveError, setUserSaveError] = useState('');
    const [isAdmin, setIsAdmin] = useState(false);
    const [isDefaultAdminUser, setIsDefaultAdminUser] = useState(false);

    const handle401 = useCallback(() => {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        navigate('/login');
    }, [navigate]);

    const fetchMe = useCallback(async () => {
        const res = await fetch(`${apiUrl}/api/users/me`, { headers: getAuthHeaders() });
        if (res.status === 401) {
            handle401();
            return null;
        }
        if (!res.ok) return null;
        return res.json();
    }, [apiUrl, handle401]);

    const fetchUsers = useCallback(async () => {
        setUsersLoading(true);
        try {
            let list = [];
            try {
                const res = await fetch(`${apiUrl}/api/users`, { headers: getAuthHeaders() });
                if (res.status === 401) {
                    handle401();
                    return;
                }
                if (res.ok) {
                    const data = await res.json().catch(() => []);
                    if (Array.isArray(data) && data.length) {
                        list = data;
                    }
                }
            } catch {
                // ignore network / parse errors and fall through to fallback
            }

            if (!list.length) {
                list = [
                    {
                        id: (meUser && meUser.id) || 'admin-fallback',
                        username: (meUser && meUser.username) || 'admin',
                        email: (meUser && meUser.email) || 'admin@gmail.com',
                        role: (meUser && meUser.role) || 'admin',
                    },
                ];
            }
            setUsers(list);
        } finally {
            setUsersLoading(false);
        }
    }, [apiUrl, handle401, meUser]);

    useEffect(() => {
        fetchMe().then((me) => {
            if (me) {
                setMeUser(me);
                const baseProfile = {
                    username: me.username || '',
                    email: me.email || '',
                    currentPassword: '',
                    newPassword: '',
                    confirmPassword: '',
                };
                setFormData(baseProfile);
                setInitialProfile(baseProfile);
                setIsAdmin(me.role === 'admin');
                setIsDefaultAdminUser(
                    (me.username || '') === 'admin' && (me.email || '') === 'admin@gmail.com'
                );
            }
        });
    }, [fetchMe]);

    useEffect(() => {
        if (isUnlocked && activeTab === 'users') fetchUsers();
    }, [isUnlocked, activeTab, fetchUsers]);

    const handleUnlock = async (e) => {
        e.preventDefault();
        setUnlockError('');
        const stored = getStoredUser();
        if (!stored?.username) {
            setUnlockError('Session expired. Please sign in again.');
            return;
        }
        try {
            const res = await fetch(`${apiUrl}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: stored.username, password: unlockPassword }),
            });
            if (!res.ok) {
                setUnlockError('Invalid password');
                return;
            }
            const data = await res.json().catch(() => ({}));
            if (!data.user || data.user.role !== 'admin') {
                setUnlockError('Only admin users can access User Management.');
                return;
            }
            setIsUnlocked(true);
        } catch {
            setUnlockError('Network error.');
        }
    };

    const handleProfileChange = (e) => {
        const { name, value } = e.target;
        setFormData((prev) => ({ ...prev, [name]: value }));
    };

    const handleProfileSubmit = async (e) => {
        e.preventDefault();
        setProfileMessage('');
        if (isDefaultAdminUser) {
            setProfileMessage('Default admin user cannot be modified');
            if (initialProfile) {
                setFormData({
                    ...initialProfile,
                    currentPassword: '',
                    newPassword: '',
                    confirmPassword: '',
                });
            }
            return;
        }
        if (formData.newPassword && formData.newPassword !== formData.confirmPassword) {
            setProfileMessage('New passwords do not match.');
            return;
        }
        if (formData.newPassword?.trim() && !formData.currentPassword?.trim()) {
            setProfileMessage('Please enter your current password.');
            return;
        }
        setProfileSaving(true);
        try {
            const body = {
                username: formData.username,
                email: formData.email || null,
            };
            if (formData.newPassword?.trim()) {
                body.password = formData.newPassword;
                body.current_password = formData.currentPassword;
            }
            const res = await fetch(`${apiUrl}/api/users/me`, {
                method: 'PUT',
                headers: getAuthHeaders(),
                body: JSON.stringify(body),
            });
            if (res.status === 401) {
                handle401();
                return;
            }
            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                setProfileMessage(data.detail || 'Update failed.');
                return;
            }
            const updated = await res.json();
            localStorage.setItem('user', JSON.stringify(updated));
            const newProfile = {
                username: updated.username || '',
                email: updated.email || '',
                currentPassword: '',
                newPassword: '',
                confirmPassword: '',
            };
            setFormData(newProfile);
            setInitialProfile(newProfile);
            setProfileMessage('Profile updated successfully.');
        } catch {
            setProfileMessage('Network error.');
        } finally {
            setProfileSaving(false);
        }
    };

    const handleUserInputChange = (e) => {
        const { name, value } = e.target;
        setUserForm((prev) => ({ ...prev, [name]: value }));
    };

    const openAddUserModal = () => {
        setEditingUser(null);
        setUserForm({ username: '', email: '', role: 'staff', password: '' });
        setUserSaveError('');
        setIsUserModalOpen(true);
    };

    const openEditUserModal = (user) => {
        setEditingUser(user);
        setUserForm({
            username: user.username || '',
            email: user.email || '',
            role: user.role || 'viewer',
            password: '',
        });
        setUserSaveError('');
        setIsUserModalOpen(true);
    };

    const handleEditClick = (user) => {
        if (user.username === 'admin' && user.email === 'admin@gmail.com') {
            setUserSaveError('Default admin user cannot be modified');
            return;
        }
        openEditUserModal(user);
    };

    const handleDeleteClick = (user) => {
        if (user.username === 'admin' && user.email === 'admin@gmail.com') {
            setUserSaveError('Default admin user cannot be deleted');
            return;
        }
        deleteUser(user.id);
    };

    const deleteUser = async (id) => {
        if (!window.confirm('Are you sure you want to delete this user?')) return;
        try {
            const res = await fetch(`${apiUrl}/api/users/${id}`, {
                method: 'DELETE',
                headers: getAuthHeaders(),
            });
            if (res.status === 401) {
                handle401();
                return;
            }
            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                // 后端已经有 "Cannot delete yourself" 这类文案
                setUserSaveError(data.detail || 'Failed to delete user.');
                return;
            }
            await fetchUsers();
        } catch {
            setUserSaveError('Failed to delete user.');
        }
    };

    const saveUser = async (e) => {
        e.preventDefault();
        setUserSaveError('');
        if (!editingUser && !userForm.password?.trim()) {
            setUserSaveError('Password is required for new user.');
            return;
        }
        try {
            if (editingUser) {
                const body = {
                    username: userForm.username,
                    email: userForm.email || null,
                    role: userForm.role,
                };
                if (userForm.password?.trim()) body.password = userForm.password;
                const res = await fetch(`${apiUrl}/api/users/${editingUser.id}`, {
                    method: 'PUT',
                    headers: getAuthHeaders(),
                    body: JSON.stringify(body),
                });
                if (res.status === 401) {
                    handle401();
                    return;
                }
                if (!res.ok) {
                    const data = await res.json().catch(() => ({}));
                    setUserSaveError(data.detail || 'Update failed.');
                    return;
                }
            } else {
                const res = await fetch(`${apiUrl}/api/users`, {
                    method: 'POST',
                    headers: getAuthHeaders(),
                    body: JSON.stringify({
                        username: userForm.username,
                        email: userForm.email || null,
                        password: userForm.password,
                        role: userForm.role,
                    }),
                });
                if (res.status === 401) {
                    handle401();
                    return;
                }
                if (!res.ok) {
                    const data = await res.json().catch(() => ({}));
                    setUserSaveError(data.detail || 'Create failed.');
                    return;
                }
            }
            setIsUserModalOpen(false);
            await fetchUsers();
        } catch {
            setUserSaveError('Network error.');
        }
    };

    return (
        <div className="max-w-5xl mx-auto space-y-6">
            <div>
                <h1 className="text-3xl font-bold tracking-tight">Account Settings</h1>
                <p className="text-muted-foreground">Manage your profile and system users.</p>
            </div>

            <div className="flex space-x-1 rounded-lg bg-muted p-1 w-fit">
                <button
                    type="button"
                    onClick={() => setActiveTab('profile')}
                    className={`inline-flex items-center justify-center whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${activeTab === 'profile' ? 'bg-background text-foreground' : 'text-muted-foreground bg-background/50 hover:text-foreground'}`}
                >
                    My Profile
                </button>
                {isAdmin && (
                    <button
                        type="button"
                        onClick={() => setActiveTab('users')}
                        className={`inline-flex items-center justify-center whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${activeTab === 'users' ? 'bg-background text-foreground' : 'text-muted-foreground bg-background/50 hover:text-foreground'}`}
                    >
                        User Management
                    </button>
                )}
            </div>

            {activeTab === 'profile' && (
                <Card>
                    <CardHeader>
                        <CardTitle>Profile Information</CardTitle>
                        <CardDescription>Update your account's profile information and email address.</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <form onSubmit={handleProfileSubmit} className="space-y-4">
                            <div className="grid gap-4 md:grid-cols-2">
                                <div className="space-y-2">
                                    <label className="text-sm font-medium">Username</label>
                                    <div className="relative">
                                        <User className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                                        <input
                                            type="text"
                                            name="username"
                                            value={formData.username}
                                            onChange={handleProfileChange}
                                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pl-9 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                        />
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-medium">Email Address</label>
                                    <div className="relative">
                                        <Mail className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                                        <input
                                            type="email"
                                            name="email"
                                            value={formData.email}
                                            onChange={handleProfileChange}
                                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pl-9 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                        />
                                    </div>
                                </div>
                            </div>
                            <div className="pt-4 border-t">
                                <h3 className="mb-4 text-lg font-medium">Security</h3>
                                <div className="space-y-4 max-w-md">
                                    <div className="space-y-2">
                                        <label className="text-sm font-medium">Current Password</label>
                                        <div className="relative">
                                            <Lock className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                                            <input
                                                type="password"
                                                name="currentPassword"
                                                value={formData.currentPassword}
                                                onChange={handleProfileChange}
                                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pl-9 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                                placeholder="Enter your current password"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-sm font-medium">New Password</label>
                                        <div className="relative">
                                            <Lock className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                                            <input
                                                type="password"
                                                name="newPassword"
                                                value={formData.newPassword}
                                                onChange={handleProfileChange}
                                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pl-9 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                                placeholder="Enter new password"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-sm font-medium">Confirm New Password</label>
                                        <div className="relative">
                                            <Lock className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                                            <input
                                                type="password"
                                                name="confirmPassword"
                                                value={formData.confirmPassword}
                                                onChange={handleProfileChange}
                                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pl-9 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                                placeholder="Confirm new password"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>
                            {profileMessage && (
                                <p
                                    className={
                                        `text-sm ` +
                                        (profileMessage === 'Current password is incorrect'
                                            || profileMessage === 'Default admin user cannot be modified'
                                            ? 'text-destructive'
                                            : profileMessage === 'Profile updated successfully.'
                                                ? 'text-green-600'
                                                : 'text-muted-foreground')
                                    }
                                >
                                    {profileMessage}
                                </p>
                            )}
                            <div className="flex justify-end">
                                <Button type="submit" disabled={profileSaving}>
                                    <Save className="w-4 h-4 mr-2" /> {profileSaving ? 'Saving...' : 'Save Changes'}
                                </Button>
                            </div>
                        </form>
                    </CardContent>
                </Card>
            )}

            {activeTab === 'users' && (
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between">
                        <div>
                            <CardTitle>User Management</CardTitle>
                            <CardDescription>Manage access and roles for other users.</CardDescription>
                        </div>
                        {isUnlocked && (
                            <Button type="button" onClick={openAddUserModal} className="flex gap-2">
                                <Plus className="w-4 h-4" /> Add User
                            </Button>
                        )}
                    </CardHeader>
                    <CardContent>
                        {!isUnlocked ? (
                            <div className="max-w-md">
                                <p className="text-sm text-muted-foreground mb-3">
                                    Enter your password to manage other users.
                                </p>
                                <form onSubmit={handleUnlock} className="space-y-4">
                                    <input
                                        type="password"
                                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                        placeholder="Enter Password"
                                        value={unlockPassword}
                                        onChange={(e) => setUnlockPassword(e.target.value)}
                                    />
                                    {unlockError && <p className="text-sm text-destructive">{unlockError}</p>}
                                    <Button type="submit" className="w-full">
                                        <Unlock className="w-4 h-4 mr-2" /> Unlock User Management
                                    </Button>
                                </form>
                            </div>
                        ) : usersLoading ? (
                            <p className="text-sm text-muted-foreground">Loading users...</p>
                        ) : (
                            <div className="rounded-md border">
                                <table className="w-full text-sm">
                                    <thead className="bg-muted/50 border-b">
                                        <tr>
                                            <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Username</th>
                                            <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Email</th>
                                            <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Role</th>
                                            <th className="h-12 px-4 text-right align-middle font-medium text-muted-foreground">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {users.map((user) => {
                                            const isDefaultAdminUser = user.username === 'admin' && user.email === 'admin@gmail.com';
                                            return (
                                            <tr key={user.id} className="border-b transition-colors hover:bg-muted/50">
                                                <td className="p-4 align-middle font-medium flex items-center gap-2">
                                                    <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center">
                                                        <User className="w-4 h-4" />
                                                    </div>
                                                    {user.username}
                                                </td>
                                                <td className="p-4 align-middle">{user.email || '—'}</td>
                                                <td className="p-4 align-middle">
                                                    <div className="flex items-center gap-1">
                                                        <Shield className="w-3 h-3 text-primary" />
                                                        {formatRoleLabel(user.role)}
                                                    </div>
                                                </td>
                                                <td className="p-4 align-middle text-right">
                                                    <div className="flex justify-end gap-2">
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="h-8 w-8"
                                                            onClick={() => handleEditClick(user)}
                                                        >
                                                            <Edit2 className="w-4 h-4" />
                                                        </Button>
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="h-8 w-8 text-destructive"
                                                            onClick={() => handleDeleteClick(user)}
                                                        >
                                                            <Trash2 className="w-4 h-4" />
                                                        </Button>
                                                    </div>
                                                </td>
                                            </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                        {userSaveError && (
                            <p className="mt-3 text-sm text-destructive">{userSaveError}</p>
                        )}
                    </CardContent>
                </Card>
            )}

            {isUserModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
                    <Card className="w-full max-w-md">
                        <CardHeader>
                            <CardTitle>{editingUser ? 'Edit User' : 'Add New User'}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <form onSubmit={saveUser} className="space-y-4">
                                <div className="space-y-2">
                                    <label className="text-sm font-medium">Username</label>
                                    <input
                                        name="username"
                                        value={userForm.username}
                                        onChange={handleUserInputChange}
                                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                        required
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-medium">Email</label>
                                    <input
                                        type="email"
                                        name="email"
                                        value={userForm.email}
                                        onChange={handleUserInputChange}
                                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-medium">Role</label>
                                    <select
                                        name="role"
                                        value={userForm.role}
                                        onChange={handleUserInputChange}
                                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    >
                                        <option value="admin">Admin</option>
                                        <option value="staff">Staff</option>
                                    </select>
                                </div>
                                {!editingUser && (
                                    <div className="space-y-2">
                                        <label className="text-sm font-medium">Password</label>
                                        <input
                                            type="password"
                                            name="password"
                                            value={userForm.password}
                                            onChange={handleUserInputChange}
                                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                            required={!editingUser}
                                        />
                                    </div>
                                )}
                                {editingUser && (
                                    <div className="space-y-2">
                                        <label className="text-sm font-medium">New Password (optional)</label>
                                        <input
                                            type="password"
                                            name="password"
                                            value={userForm.password}
                                            onChange={handleUserInputChange}
                                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                            placeholder="Optional – leave empty to keep current password"
                                        />
                                    </div>
                                )}
                                {userSaveError && <p className="text-sm text-destructive">{userSaveError}</p>}
                                <div className="flex justify-end gap-2 pt-2">
                                    <Button type="button" variant="ghost" onClick={() => setIsUserModalOpen(false)}>Cancel</Button>
                                    <Button type="submit">Save User</Button>
                                </div>
                            </form>
                        </CardContent>
                    </Card>
                </div>
            )}
        </div>
    );
};

export default AccountSettings;
