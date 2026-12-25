/** 外での変更を調べる・確かめる。テストでは偽物に差し替える。 */
export interface ExternalChanges {
  /** 更新時刻と大きさから作る印。ファイルが無ければ null。 */
  stamp(path: string): Promise<string | null>;
  /** 外で変わったファイルを読み直すか聞く。読み直すなら true。 */
  confirmReload(fileName: string): Promise<boolean>;
}
