import { basename, dirname } from 'path'
import { photoNumberIn } from './exiftool'
import { namesSavedAs, newestRecordAt } from './database'
import type { WhoseFile } from './savePlace'

/** Whose file it is, from the file itself and the download records (Vera's 3.46 rule 1). */
export const whoseFile: WhoseFile = {
  inside: photoNumberIn,
  recorded: path => newestRecordAt(dirname(path), basename(path)),
  namesOf: namesSavedAs,
}
