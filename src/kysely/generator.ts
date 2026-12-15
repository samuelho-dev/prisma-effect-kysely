import type { DMMF } from '@prisma/generator-helper';
import type { JoinTableInfo } from '../prisma/relation.js';
import { generateFileHeader } from '../utils/codegen.js';
import { generateDBInterface } from './type.js';

/**
 * Kysely domain generator - orchestrates Kysely integration
 */
export class KyselyGenerator {
  constructor(private readonly importExtension = '.js') {}

  /**
   * Generate DB interface for all models and join tables
   */
  generateDBInterface(models: readonly DMMF.Model[], joinTables: JoinTableInfo[] = []) {
    return generateDBInterface(models, joinTables);
  }

  /**
   * Generate kysely.ts: the native table interfaces and the DB map. They live apart from
   * types.ts so code that only needs codecs never loads Kysely's declarations.
   */
  generateKyselyFile(models: readonly DMMF.Model[], joinTables: JoinTableInfo[] = []) {
    const imports =
      models.length > 0 || joinTables.length > 0
        ? `import type { ColumnType } from "kysely";\nimport type * as Codecs from "./types${this.importExtension}";\n\n`
        : '';
    return `${generateFileHeader()}\n\n${imports}${generateDBInterface(models, joinTables)}`;
  }

  /**
   * Generate index.ts re-export file
   */
  generateIndexFile() {
    const extension = this.importExtension;
    return `export * from "./enums${extension}";\nexport * from "./ids${extension}";\nexport * from "./types${extension}";\nexport * from "./kysely${extension}";`;
  }
}
