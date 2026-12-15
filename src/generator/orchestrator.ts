import type { DMMF, GeneratorOptions } from '@prisma/generator-helper';
import { EffectGenerator } from '../effect/generator.js';
import { KyselyGenerator } from '../kysely/generator.js';
import { PrismaGenerator } from '../prisma/generator.js';
import type { JoinTableInfo } from '../prisma/relation.js';
import { FileManager } from '../utils/file-manager.js';
import { toPascalCase } from '../utils/naming.js';
import {
  type GeneratorConfig,
  importExtension,
  isMultiDomainEnabled,
  parseGeneratorConfig,
} from './config.js';
import { type DomainInfo, detectDomains } from './domain-detector.js';

/**
 * Orchestrates the generation of Effect Schema types from Prisma schema
 * Uses domain-driven generators: Prisma → Effect → Kysely
 *
 * Supports two modes:
 * 1. Single output (default): All schemas in one directory
 * 2. Multi-domain: Separate contract libraries per domain
 */
export class GeneratorOrchestrator {
  private readonly config: GeneratorConfig;
  private readonly fileManager: FileManager;
  private readonly prismaGen: PrismaGenerator;
  private readonly effectGen: EffectGenerator;
  private readonly kyselyGen: KyselyGenerator;

  constructor(options: GeneratorOptions) {
    this.config = parseGeneratorConfig(options);

    this.fileManager = new FileManager(this.config.output);
    this.prismaGen = new PrismaGenerator(options.dmmf);
    this.effectGen = new EffectGenerator(options.dmmf, importExtension(this.config));
    this.kyselyGen = new KyselyGenerator(importExtension(this.config));
  }

  /**
   * Main generation entry point
   * Orchestrates all generation steps
   *
   * 1. Group models by namespace when multi-domain mode is enabled.
   * 2. Generate schemas in one output or split by namespace.
   */
  async generate(options: GeneratorOptions) {
    // Check if multi-domain mode is enabled
    if (isMultiDomainEnabled(this.config)) {
      await this.generateMultiDomain(options);
    } else {
      await this.generateSingleOutput();
    }
  }

  /**
   * Generate schemas in single-output mode (default)
   */
  private async generateSingleOutput() {
    await this.fileManager.ensureDirectory();
    await this.generateOutput(
      this.fileManager,
      this.prismaGen.getModels(),
      this.prismaGen.getManyToManyJoinTables()
    );
  }

  /**
   * Generate schemas in multi-domain mode
   * Separate contract libraries per domain
   */
  private async generateMultiDomain(options: GeneratorOptions) {
    const domains = detectDomains(options.dmmf);

    for (const domain of domains) {
      await this.generateForDomain(domain);
    }
  }

  /**
   * Generate schemas for a specific domain
   */
  private async generateForDomain(domain: DomainInfo) {
    const domainOutputPath = `${this.config.output}/${domain.name}/src/generated`;
    const domainFileManager = new FileManager(domainOutputPath);
    await domainFileManager.ensureDirectory();

    const domainJoinTables = this.prismaGen
      .getManyToManyJoinTables()
      .filter((jt) => domain.models.some((m) => m.name === jt.modelA || m.name === jt.modelB));

    await this.generateOutput(domainFileManager, domain.models, domainJoinTables);
  }

  private async generateOutput(
    fileManager: FileManager,
    models: readonly DMMF.Model[],
    joinTables: JoinTableInfo[]
  ) {
    const enums = this.prismaGen.getEnums();
    // Each domain retains every brand, including those referenced across namespaces.
    const ids: { name: string; schema: string }[] = [];
    for (const model of this.prismaGen.getModels()) {
      const schema = this.effectGen.generateBrandedIdSchema(
        model,
        this.prismaGen.getModelFields(model)
      );
      if (schema) ids.push({ name: `${toPascalCase(model.name)}Id`, schema });
    }

    const modelSchemas = models
      .map((model) =>
        this.effectGen.generateModelSchema(model, this.prismaGen.getModelFields(model))
      )
      .join('\n\n');
    const joinTableSchemas =
      joinTables.length > 0 ? this.effectGen.generateJoinTableSchemas(joinTables) : '';
    const body = `// ===== Model Schemas =====\n${modelSchemas}${
      joinTableSchemas ? `\n\n${joinTableSchemas}` : ''
    }`;
    const header = this.effectGen.generateTypesHeader(
      enums.length > 0,
      ids.map((id) => id.name),
      body
    );

    await Promise.all([
      fileManager.writeFile('enums.ts', this.effectGen.generateEnums(enums)),
      fileManager.writeFile('ids.ts', this.effectGen.generateIdsFile(ids.map((id) => id.schema))),
      fileManager.writeFile('types.ts', `${header}\n\n${body}`),
      fileManager.writeFile('kysely.ts', this.kyselyGen.generateKyselyFile(models, joinTables)),
      fileManager.writeFile('index.ts', this.kyselyGen.generateIndexFile()),
    ]);
  }
}
