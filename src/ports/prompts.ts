/** 利用者への確かめと知らせ。テストでは偽物に差し替える。 */
export interface Prompts {
  /** 未保存の変更をどうするか聞く。新規の文書なら fileName は null。 */
  confirmUnsaved(fileName: string | null): Promise<'save' | 'discard' | 'cancel'>;
  /** 利用者にメッセージを知らせる。 */
  notify(message: string): Promise<void>;
}
