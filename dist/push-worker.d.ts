export interface PushScope {
    readonly location: {
        readonly origin: string;
    };
    readonly registration: {
        showNotification(title: string, options: {
            body?: string;
            tag?: string;
            data: {
                url: string;
            };
        }): Promise<void>;
    };
    readonly clients: {
        matchAll(options: {
            type: 'window';
            includeUncontrolled: boolean;
        }): Promise<readonly {
            readonly url: string;
            focus(): Promise<unknown>;
            navigate(url: string): Promise<unknown>;
        }[]>;
        openWindow(url: string): Promise<unknown>;
    };
    addEventListener(type: string, handler: (event: any) => void): void;
}
export interface PushOptions {
    /** Shown when a message cannot be read. Usually the app's name. */
    readonly fallbackTitle: string;
}
export declare function pushWorker(options: PushOptions, scope?: PushScope): void;
