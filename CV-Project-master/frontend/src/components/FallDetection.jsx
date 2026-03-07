import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Button } from './ui/button';
import { Save, Timer, RotateCcw } from 'lucide-react';
import { getApiBaseUrl, getWSUrl } from '../apiConfig';
import { cn } from '../lib/utils';
import StreamPlayer from './StreamPlayer';

const FallDetection = () => {
    const apiUrl = getApiBaseUrl();
    const videoContainerRef = useRef(null);

    const [cameras, setCameras] = useState([]);
    const [selectedCamera, setSelectedCamera] = useState('');
    const [detectionSensitivity, setDetectionSensitivity] = useState(1);
    const [inactivityTimer, setInactivityTimer] = useState(1);
    const [stats, setStats] = useState({ fps: 0, people_count: 0 });

    useEffect(() => {
        const fetchCameras = async () => {
            try {
                const res = await fetch(`${apiUrl}/api/cameras`);
                const data = await res.json();
                const enabledCameras = data.filter((c) => c.enabled);
                setCameras(enabledCameras);
                if (enabledCameras.length > 0 && !selectedCamera) {
                    setSelectedCamera(enabledCameras[0].id);
                }
            } catch (err) {
                console.error('Failed to fetch cameras:', err);
            }
        };
        fetchCameras();
    }, [apiUrl]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (!selectedCamera) return;
        const fetchConfig = async () => {
            try {
                const res = await fetch(`${apiUrl}/api/fall-detection-config/${selectedCamera}`);
                if (res.ok) {
                    const data = await res.json();
                    setDetectionSensitivity(data.detection_sensitivity ?? 1);
                    setInactivityTimer(data.inactivity_timer_seconds ?? 1);
                }
            } catch {
                // No config yet, keep current value
            }
        };
        fetchConfig();
    }, [selectedCamera, apiUrl]);

    const handleStats = useCallback((s) => setStats(s), []);
    const wsUrl = selectedCamera ? getWSUrl(`/ws/${selectedCamera}`) : null;
    const selectedCam = cameras.find((c) => c.id === selectedCamera);

    const [saving, setSaving] = useState(false);
    const [saveMessage, setSaveMessage] = useState('');

    const handleSave = async () => {
        if (!selectedCamera) {
            setSaveMessage('Please select a camera.');
            setTimeout(() => setSaveMessage(''), 3000);
            return;
        }
        setSaving(true);
        setSaveMessage('');
        try {
            const res = await fetch(`${apiUrl}/api/fall-detection-config/${selectedCamera}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    enabled: true,
                    detection_sensitivity: Math.min(100, Math.max(0, Number(detectionSensitivity) || 1)),
                    inactivity_timer_seconds: Math.max(1, parseInt(String(inactivityTimer), 10) || 1),
                }),
            });
            if (res.ok) {
                setSaveMessage('Configuration saved. Fall detection is now active for this camera.');
            } else {
                const err = await res.json();
                setSaveMessage(`Error: ${err.detail || 'Failed to save'}`);
            }
        } catch (err) {
            setSaveMessage(`Error: ${err.message}`);
        }
        setSaving(false);
        setTimeout(() => setSaveMessage(''), 5000);
    };

    const handleReset = () => {
        setDetectionSensitivity(1);
        setInactivityTimer(1);
        setSaveMessage('');
    };

    return (
        <div className="flex flex-col h-full space-y-6">
            <div className="flex items-center justify-between">
                <h1 className="text-3xl font-bold tracking-tight">Fall Detection Configuration</h1>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 flex-1 min-h-0">
                {/* Configuration Sidebar */}
                <Card className="lg:col-span-1 overflow-y-auto">
                    <CardHeader>
                        <CardTitle>Detection Parameters</CardTitle>
                        <CardDescription>Configure detection triggers.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-6">
                        <div className="space-y-2">
                            <label className="text-sm font-medium">Select Camera</label>
                            <select
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                value={selectedCamera}
                                onChange={(e) => setSelectedCamera(e.target.value)}
                            >
                                {cameras.length === 0 && <option value="">No cameras available</option>}
                                {cameras.map((cam) => (
                                    <option key={cam.id} value={cam.id}>{cam.name}</option>
                                ))}
                            </select>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium flex justify-between items-center">
                                <span>Detection Sensitivity</span>
                                <span className="text-muted-foreground">{detectionSensitivity}%</span>
                            </label>
                            <input
                                type="range"
                                min="0"
                                max="100"
                                value={detectionSensitivity}
                                onChange={(e) => setDetectionSensitivity(Number(e.target.value))}
                                className="w-full h-2 bg-secondary rounded-lg appearance-none cursor-pointer accent-primary"
                            />
                            <p className="text-xs text-muted-foreground">
                                Adjust the angle to trigger fall action.
                            </p>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium">Inactivity Timer (Seconds)</label>
                            <div className="relative">
                                <Timer className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                                <input
                                    type="number"
                                    min="1"
                                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pl-9 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                                    value={inactivityTimer}
                                    onChange={(e) => setInactivityTimer(e.target.value)}
                                />
                            </div>
                            <p className="text-xs text-muted-foreground">Time person remains on floor before alert is sent.</p>
                        </div>

                        <div className="pt-4 flex flex-col gap-2">
                            <Button onClick={handleSave} className="w-full" disabled={saving || !selectedCamera}>
                                <Save className="w-4 h-4 mr-2" />
                                {saving ? 'Saving...' : 'Save Configuration'}
                            </Button>
                            <Button variant="outline" onClick={handleReset} className="w-full">
                                <RotateCcw className="w-4 h-4 mr-2" />
                                Reset All
                            </Button>
                            {saveMessage && (
                                <p className={cn(
                                    'text-xs text-center',
                                    saveMessage.startsWith('Error') ? 'text-destructive' : 'text-green-500'
                                )}>
                                    {saveMessage}
                                </p>
                            )}
                        </div>
                    </CardContent>
                </Card>

                {/* Live Preview */}
                <Card className="lg:col-span-2 overflow-hidden flex flex-col bg-black">
                    <div ref={videoContainerRef} className="relative flex-1 min-h-[400px]">
                        {wsUrl ? (
                            <StreamPlayer
                                wsUrl={wsUrl}
                                className="w-full h-full"
                                alt={selectedCam?.name || 'Camera Feed'}
                                onStats={handleStats}
                            />
                        ) : (
                            <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
                                <p>Select a camera to view the feed</p>
                            </div>
                        )}
                    </div>
                    <div className="p-2 bg-card border-t flex justify-between items-center text-xs text-muted-foreground">
                        <span>{selectedCam?.name || 'No camera selected'}</span>
                        <span>FPS: {stats.fps}</span>
                    </div>
                </Card>
            </div>
        </div>
    );
};

export default FallDetection;
