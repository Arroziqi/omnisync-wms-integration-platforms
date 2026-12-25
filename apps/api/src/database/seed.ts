import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { DataSource, DataSourceOptions } from 'typeorm';
import databaseConfig from '../config/database.config';
import { EncryptionService } from '../modules/marketplace/encryption.service';
import { PermissionEntity } from './entities/permission.entity';
import { ProductEntity } from './entities/product.entity';
import { RolePermissionEntity } from './entities/role-permission.entity';
import { RoleEntity } from './entities/role.entity';
import { UserEntity } from './entities/user.entity';
import { seedSampleData } from './sample-data';

const PERMISSIONS: Record<string, string> = {
  'users:read': 'Read user list',
  'users:write': 'Create and update users',
  'users:delete': 'Delete users',
  'roles:read': 'Read roles',
  'roles:write': 'Create and assign roles',
  'marketplace:read': 'View marketplace accounts',
  'marketplace:write': 'Connect/disconnect marketplace accounts',
  'products:read': 'Read products',
  'products:write': 'Create and update products',
  'inventory:read': 'Read inventory',
  'inventory:write': 'Adjust inventory',
  'orders:read': 'Read orders',
  'orders:write': 'Update and resync orders',
  'sync:read': 'View sync jobs',
  'sync:write': 'Retry and discard failed sync jobs',
};

/** The admin role passes every permission check, so it needs no rows here. */
const ROLES = [
  { name: 'admin', description: 'Full system access', grants: () => false },
  {
    name: 'operator',
    description: 'Operational access to orders, inventory, and marketplace',
    grants: (key: string) => !key.startsWith('users:') && !key.startsWith('roles:'),
  },
  { name: 'viewer', description: 'Read-only access', grants: (key: string) => key.endsWith(':read') },
];

/** Local development only: known password and fictional data. Safe to run twice. */
async function seed(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The seed creates an admin with a public password; it must not run in production');
  }

  // Outside production this also creates missing tables (synchronize).
  const db = await new DataSource(databaseConfig() as DataSourceOptions).initialize();
  try {
    for (const [key, description] of Object.entries(PERMISSIONS)) {
      const exists = await db.manager.existsBy(PermissionEntity, { key });
      if (!exists) await db.manager.save(PermissionEntity, { key, description });
    }
    const permissions = await db.manager.find(PermissionEntity);

    for (const { name, description, grants } of ROLES) {
      if (await db.manager.existsBy(RoleEntity, { name })) continue;
      const role = await db.manager.save(RoleEntity, { name, description });
      const granted = permissions.filter((p) => grants(p.key));
      await db.manager.save(
        RolePermissionEntity,
        granted.map((p) => ({ roleId: role.id, permissionId: p.id })),
      );
    }

    const email = 'admin@omnisync.io';
    if (!(await db.manager.existsBy(UserEntity, { email }))) {
      const admin = await db.manager.findOneByOrFail(RoleEntity, { name: 'admin' });
      await db.manager.save(UserEntity, {
        name: 'Admin User',
        email,
        passwordHash: await bcrypt.hash('Secret123!', 10),
        roleId: admin.id,
        isActive: true,
      });
      console.log(`Created ${email}`);
    }

    if ((await db.manager.count(ProductEntity)) === 0) {
      await seedSampleData(db, new EncryptionService(new ConfigService()));
      console.log('Created sample products and three mock stores');
    }
  } finally {
    await db.destroy();
  }
}

seed().catch((err) => {
  console.error('Seeding failed:', err);
  process.exitCode = 1;
});
