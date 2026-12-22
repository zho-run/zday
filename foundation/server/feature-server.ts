/** 一个功能在服务器这边交的东西。 */
export interface FeatureServer {
  id: string;
  /** 建表与升级步骤，只能往后加。 */
  migrations: readonly string[];
}
