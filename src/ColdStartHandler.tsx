import { useState, useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import { checkBackendHealth } from '@/lib/api';

interface ColdStartHandlerProps {
  children: React.ReactNode;
}

export function ColdStartHandler({ children }: ColdStartHandlerProps) {
  const [isBackendReady, setIsBackendReady] = useState(false);
  const [isChecking, setIsChecking] = useState(true);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    checkBackend();
  }, []);

  const checkBackend = async () => {
    setIsChecking(true);
    try {
      const health = await checkBackendHealth();
      if (health && health.status === 'ok') {
        setIsBackendReady(true);
        setIsChecking(false);
        return;
      }
    } catch (error) {
      console.log('Backend not ready, retrying...');
    }

    // Retry after 3 seconds
    if (retryCount < 10) {
      setRetryCount(prev => prev + 1);
      setTimeout(checkBackend, 3000);
    } else {
      setIsChecking(false);
    }
  };

  if (isChecking) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center space-y-4">
          <Loader2 className="h-12 w-12 animate-spin text-primary mx-auto" />
          <div>
            <h2 className="text-xl font-semibold mb-2">Connecting to Server</h2>
            <p className="text-muted-foreground">
              {retryCount > 0 
                ? `Wake up in progress... (Attempt ${retryCount}/10)` 
                : 'Establishing connection...'}
            </p>
            <p className="text-sm text-muted-foreground mt-2">
              First connection may take 30-60 seconds due to free tier cold start
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!isBackendReady) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center space-y-4 max-w-md">
          <div className="text-6xl mb-4">⚠️</div>
          <h2 className="text-xl font-semibold">Server Unavailable</h2>
          <p className="text-muted-foreground">
            Unable to connect to the backend server. This might be due to:
          </p>
          <ul className="text-left text-sm text-muted-foreground space-y-2">
            <li>• Render free tier cold start (wait 30-60 seconds)</li>
            <li>• Backend server is restarting</li>
            <li>• Network connectivity issues</li>
          </ul>
          <button
            onClick={() => {
              setRetryCount(0);
              setIsChecking(true);
              checkBackend();
            }}
            className="mt-4 px-6 py-2 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
