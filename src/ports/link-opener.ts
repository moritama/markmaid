/** URL を OS の既定のアプリで開く。テストでは偽物に差し替える */
export interface LinkOpener {
  open(url: string): Promise<void>;
}
