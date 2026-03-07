import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Button } from './ui/button';
import { Activity, Lock, Mail } from 'lucide-react';
import { getApiBaseUrl } from '../apiConfig';

const Login = ({ onLogin }) => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [backendOk, setBackendOk] = useState(null); 
    const navigate = useNavigate();

   
    useEffect(() => {
        let cancelled = false;
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        fetch(`${getApiBaseUrl()}/api/health`, { signal: ctrl.signal })
            .then((r) => r.json())
            .then((data) => { if (!cancelled && data?.ok) setBackendOk(true); })
            .catch(() => { if (!cancelled) setBackendOk(false); })
            .finally(() => { clearTimeout(t); });
        return () => { cancelled = true; ctrl.abort(); };
    }, []);

    
    const canSubmit = backendOk === true && !loading;

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setLoading(true);
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        try {
            const res = await fetch(`${getApiBaseUrl()}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password }),
                signal: controller.signal,
            });
            clearTimeout(timeoutId);
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                const msg = Array.isArray(data.detail) ? data.detail.map((d) => d.msg || d.message).join(', ') : (data.detail || 'Invalid credentials.');
                setError(msg);
                return;
            }
            if (!data.access_token || !data.user) {
                setError('Invalid response from server.');
                return;
            }
            onLogin(data.access_token, data.user);
            navigate('/');
        } catch (err) {
            if (err.name === 'AbortError') {
                setError('登录超时。请确认已在 CV-Project-master/backend 下启动后端（端口 8000）。');
            } else {
                setError('无法连接后端，请先启动后端服务。');
            }
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-muted/20">
            <div className="w-full max-w-md p-4 space-y-6">
                <div className="flex flex-col items-center space-y-2 text-center">
                    <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
                        <Activity className="h-6 w-6 text-primary" />
                    </div>
                    <h1 className="text-2xl font-bold tracking-tight">Entrance Analysis System</h1>
                    <p className="text-sm text-muted-foreground">Enter your credentials to access the dashboard</p>
                </div>

                {backendOk === false && (
                    <div className="rounded-md bg-destructive/15 text-destructive px-4 py-2 text-sm text-center">
                        无法连接后端。请先在 <strong>CV-Project-master/backend</strong> 目录运行：<br />
                        <code className="bg-muted px-1">python -m uvicorn main:app --host 0.0.0.0 --port 8000</code>
                    </div>
                )}

                <Card>
                    <CardHeader>
                        <CardTitle>Sign In</CardTitle>
                        <CardDescription>Sign in with your account</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="space-y-2">
                                <label className="text-sm font-medium">Email</label>
                                <div className="relative">
                                    <Mail className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                                    <input
                                        type="email"
                                        autoComplete="email"
                                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring pl-9"
                                        placeholder="Enter your email"
                                        value={email}
                                        onChange={(e) => setEmail(e.target.value)}
                                        required
                                    />
                                </div>
                            </div>
                            <div className="space-y-2">
                                <label className="text-sm font-medium">Password</label>
                                <div className="relative">
                                    <Lock className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                                    <input
                                        type="password"
                                        autoComplete="current-password"
                                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring pl-9"
                                        placeholder="Enter your password"
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        required
                                    />
                                </div>
                            </div>

                            {error && (
                                <div className="text-sm text-destructive text-center">
                                    {error}
                                </div>
                            )}

                            <Button type="submit" className="w-full" disabled={!canSubmit}>
                                {loading ? 'Signing in...' : backendOk === true ? 'Sign In' : 'Checking backend...'}
                            </Button>
                        </form>
                    </CardContent>
                </Card>
            </div>
        </div>
    );
};

export default Login;
