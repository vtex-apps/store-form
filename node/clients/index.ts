import { IOClients } from '@vtex/api'

import { MasterDataClient } from './masterData'

export class Clients extends IOClients {
  public get masterData() {
    return this.getOrSet('storeFormMasterData', MasterDataClient)
  }
}
