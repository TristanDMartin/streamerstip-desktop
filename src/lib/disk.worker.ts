import {findDisk} from './portrait'
self.onmessage=({data})=>self.postMessage(findDisk(data.pixels,data.width,data.height))
