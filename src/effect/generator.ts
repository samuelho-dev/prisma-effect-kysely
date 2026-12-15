import type { DMMF } from '@prisma/generator-helper';
import {
  buildForeignKeyMap,
  getModelIdBrandModel,
  type JoinTableInfo,
} from '../prisma/relation.js';
import { getFieldOperationConfig, getFieldDbName } from '../prisma/type.js';
import { generateFileHeader } from '../utils/codegen.js';
import { toPascalCase } from '../utils/naming.js';
import { generateEnumsFile } from './enum.js';
import { generateJoinTableSchema } from './join-table.js';
import { buildFieldType } from './type.js';

/**
 * Effect domain generator - orchestrates Effect Schema generation
 */
export class EffectGenerator {
  constructor(
    private readonly dmmf: DMMF.Document,
    private readonly importExtension = '.js'
  ) {}

  /**
   * Generate enums.ts file content
   */
  generateEnums(enums: readonly DMMF.DatamodelEnum[]) {
    return generateEnumsFile(enums);
  }

  /**
   * Generate branded ID schema for a model
   * @returns The branded ID schema declaration + exported type, or null if no ID field
   */
  generateBrandedIdSchema(model: DMMF.Model, fields: readonly DMMF.Field[]) {
    const idField = fields.find((field) => field.isId);
    const brandModel = getModelIdBrandModel(model, this.dmmf.datamodel.models);
    if (!idField || brandModel?.name !== model.name) {
      return null;
    }

    const name = toPascalCase(model.name);
    const baseType = buildFieldType(idField, this.dmmf);

    return `export const ${name}Id = ${baseType}.pipe(Schema.brand("${name}Id"));
export type ${name}Id = typeof ${name}Id.Type;`;
  }

  /**
   * Generate select, insert, and update codecs from one shared field definition.
   */
  generateModelSchema(model: DMMF.Model, fields: readonly DMMF.Field[]) {
    const fkMap = buildForeignKeyMap(model, this.dmmf.datamodel.models);
    const name = toPascalCase(model.name);
    const fieldDefinitions = fields
      .map((field) => {
        const valueSchema =
          field.isId && !fkMap.has(field.name)
            ? `${name}Id`
            : buildFieldType(field, this.dmmf, fkMap);
        const operation = getFieldOperationConfig(model, field);
        const variants = [
          `    select: ${valueSchema}`,
          `    insert: ${operation.insertOptional ? `Schema.optionalKey(${valueSchema})` : valueSchema}`,
        ];

        if (operation.update) {
          variants.push(`    update: Schema.optionalKey(${valueSchema})`);
        }

        return `  ${field.name}: DatabaseSchema.Field({
${variants.join(',\n')},
  })`;
      })
      .join(',\n');
    const modelFields = `${name}Fields`;
    const codecs = (['select', 'insert', 'update'] as const)
      .map((variant) => this.generateOperationCodec(name, modelFields, model, fields, variant))
      .join('\n\n');

    return `const ${modelFields} = DatabaseSchema.Struct({
${fieldDefinitions}
});

${codecs}`;
  }

  private generateOperationCodec(
    modelName: string,
    modelFields: string,
    model: DMMF.Model,
    fields: readonly DMMF.Field[],
    variant: 'select' | 'insert' | 'update'
  ) {
    const codecName =
      variant === 'select'
        ? modelName
        : `${modelName}${variant === 'insert' ? 'Insert' : 'Update'}`;
    const mappedFields = fields.filter(
      (field) =>
        field.dbName !== null &&
        field.dbName !== undefined &&
        field.dbName !== field.name &&
        (variant !== 'update' || getFieldOperationConfig(model, field).update)
    );
    const extracted = `DatabaseSchema.extract(${modelFields}, "${variant}")`;
    const codec =
      mappedFields.length === 0
        ? extracted
        : `${extracted}.pipe(Schema.encodeKeys({ ${mappedFields
            .map(
              (field) => `${JSON.stringify(field.name)}: ${JSON.stringify(getFieldDbName(field))}`
            )
            .join(', ')} }))`;

    return `export const ${codecName} = ${codec};
export type ${codecName} = typeof ${codecName}.Type;`;
  }

  /**
   * Generate standalone branded ID schemas.
   */
  generateIdsFile(schemas: readonly string[]) {
    const header = generateFileHeader();
    if (schemas.length === 0) {
      return `${header}\n\nexport {};`;
    }

    const body = schemas.join('\n\n');
    const enums = this.referencedNames(
      body,
      this.dmmf.datamodel.enums.map((e) => toPascalCase(e.name))
    );
    const imports = [`import { Schema } from "effect";`];
    if (enums.length > 0) {
      imports.push(`import { ${enums.join(', ')} } from "./enums${this.importExtension}";`);
    }

    return `${header}\n\n${imports.join('\n')}\n\n${body}`;
  }

  /**
   * Generate types.ts imports and the shared operation-schema toolkit.
   */
  generateTypesHeader(hasEnums: boolean, idNames: readonly string[], body: string) {
    const header = generateFileHeader();
    const imports = [
      `import { Schema } from "effect";`,
      `import { VariantSchema } from "effect/schema";`,
    ];

    if (hasEnums) {
      const enumImports = this.dmmf.datamodel.enums.map((e) => toPascalCase(e.name)).join(', ');
      imports.push(`import { ${enumImports} } from "./enums${this.importExtension}";`);
    }

    const usedIds = this.referencedNames(body, idNames);
    if (usedIds.length > 0) {
      imports.push(`import { ${usedIds.join(', ')} } from "./ids${this.importExtension}";`);
    }

    return `${header}

${imports.join('\n')}

export * from "./ids${this.importExtension}";

const DatabaseSchema = VariantSchema.make({
  variants: ["select", "insert", "update"],
  defaultVariant: "select",
});`;
  }

  private referencedNames(source: string, names: readonly string[]) {
    const candidates = new Set(names);
    const referenced = new Set<string>();
    for (const [name] of source.matchAll(/[A-Za-z_$][\w$]*/g)) {
      if (candidates.has(name)) referenced.add(name);
    }
    return names.filter((name) => referenced.has(name));
  }

  /**
   * Generate schemas for all join tables
   */
  generateJoinTableSchemas(joinTables: JoinTableInfo[]) {
    return joinTables.map((jt) => generateJoinTableSchema(jt, this.dmmf)).join('\n\n');
  }
}
