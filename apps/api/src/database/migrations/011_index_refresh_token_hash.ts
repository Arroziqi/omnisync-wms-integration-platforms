import { MigrationInterface, QueryRunner, TableIndex } from 'typeorm';

/**
 * Tokens issued before this change were hashed with bcrypt and no longer match,
 * so their owners have to log in again. Those rows expire within seven days.
 */
export class IndexRefreshTokenHash1011 implements MigrationInterface {
  name = 'IndexRefreshTokenHash1011';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createIndex(
      'refresh_tokens',
      new TableIndex({
        name: 'UQ_refresh_tokens_token_hash',
        columnNames: ['token_hash'],
        isUnique: true,
      }),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropIndex('refresh_tokens', 'UQ_refresh_tokens_token_hash');
  }
}
