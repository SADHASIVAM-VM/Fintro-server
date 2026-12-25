import { Category } from '../models/Category';

export interface DefaultCategorySeed {
  name: string;
  color: string;
  icon: string;
  description: string;
}

export const DEFAULT_CATEGORIES: DefaultCategorySeed[] = [
  {
    name: 'Shopping',
    color: '#EC4899',
    icon: 'bag-handle-outline',
    description: 'Clothing, retail, and personal shopping',
  },
  {
    name: 'Food',
    color: '#EF4444',
    icon: 'restaurant-outline',
    description: 'Meals, dining, and groceries',
  },
  {
    name: 'Travel',
    color: '#06B6D4',
    icon: 'airplane-outline',
    description: 'Flights, transit, fuel, and commuting',
  },
  {
    name: 'Healthcare',
    color: '#8B5CF6',
    icon: 'medkit-outline',
    description: 'Medicines, doctor visits, and wellness',
  },
  {
    name: 'Housing',
    color: '#3B82F6',
    icon: 'home-outline',
    description: 'Rent, utilities, and home maintenance',
  },
  {
    name: 'Others',
    color: '#64748B',
    icon: 'ellipsis-horizontal-outline',
    description: 'Other and miscellaneous expenses',
  },
];

let ensurePromise: Promise<void> | null = null;

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function ensureDefaultCategories(): Promise<void> {
  if (ensurePromise) {
    return ensurePromise;
  }

  ensurePromise = (async () => {
    for (const def of DEFAULT_CATEGORIES) {
      const existing = await Category.findOne({
        name: { $regex: `^${escapeRegex(def.name)}$`, $options: 'i' },
        $or: [{ isDefault: true }, { createdBy: null }, { createdBy: { $exists: false } }],
      });

      if (!existing) {
        await Category.create({
          name: def.name,
          color: def.color,
          icon: def.icon,
          description: def.description,
          isDefault: true,
          isActive: true,
          createdBy: null,
        });
      } else if (!existing.isDefault || existing.createdBy !== null || existing.isActive === false) {
        existing.isDefault = true;
        existing.isActive = true;
        existing.createdBy = null;
        if (!existing.description) existing.description = def.description;
        await existing.save();
      }
    }
  })().finally(() => {
    ensurePromise = null;
  });

  return ensurePromise;
}

export async function findAccessibleCategory(categoryId: string, userId: string) {
  const cat = await Category.findById(categoryId);
  if (!cat) return { category: null, forbidden: false, inactive: false };
  const isDefault = Boolean(cat.isDefault) || !cat.createdBy;
  const isOwner = Boolean(cat.createdBy && cat.createdBy.toString() === userId);
  if (!isDefault && !isOwner) {
    return { category: null, forbidden: true, inactive: false };
  }
  if (!isDefault && cat.isActive === false) {
    return { category: null, forbidden: false, inactive: true };
  }
  return { category: cat, forbidden: false, inactive: false };
}

export async function getFallbackOthersCategoryId() {
  await ensureDefaultCategories();
  const others = await Category.findOne({
    name: { $regex: '^Others$', $options: 'i' },
    $or: [{ isDefault: true }, { createdBy: null }],
  }).select('_id');
  return others?._id ?? null;
}
