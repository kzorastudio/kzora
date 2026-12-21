'use client'

import { useEffect, useState } from 'react'
import NextImage from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { signOut, useSession } from 'next-auth/react'
import {
  LayoutDashboard,
  Package,
  FolderOpen,
  ShoppingBag,
  Tag,
  Image,
  FileText,
  LogOut,
  Menu,
  Truck,
  X,
  MessageSquare,
  Users,
  ClipboardList,
  BarChart3,
  PackageCheck,
  ClipboardCheck,
  Coins,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { can, type Capability } from '@/lib/permissions'

type NavItem = {
  href: string
  label: string
  icon: typeof LayoutDashboard
  exact: boolean
  /** Capability required to see this link. Mirrors the middleware's page rules,
   *  so the menu never offers a page the server would refuse to open. */
  capability: Capability
}

const NAV_ITEMS: NavItem[] = [
  { href: '/admin',            label: 'الرئيسية',         icon: LayoutDashboard, exact: true, capability: 'view_dashboard'  },
  { href: '/admin/stats',      label: 'الإحصائيات',       icon: BarChart3,        exact: false, capability: 'view_stats' },
  { href: '/admin/products',   label: 'المنتجات',         icon: Package,          exact: false, capability: 'view_products' },
  { href: '/admin/pricing',    label: 'الأسعار والعملة',  icon: Coins,            exact: false, capability: 'manage_prices' },
  { href: '/admin/orders',     label: 'الطلبات',          icon: ShoppingBag,      exact: false, capability: 'view_all_orders' },
  { href: '/admin/shipping-batches', label: 'دفعات الشحن', icon: PackageCheck, exact: false, capability: 'print_orders' },
  { href: '/admin/inventory',  label: 'الجرد',            icon: ClipboardCheck,   exact: false, capability: 'manage_inventory' },
  { href: '/admin/staff-orders', label: 'الطلبيات اليدوية', icon: ClipboardList,  exact: false, capability: 'create_staff_orders' },
  { href: '/admin/users',      label: 'الموظفين',        icon: Users,            exact: false, capability: 'manage_admins' },
  { href: '/admin/categories', label: 'الأقسام',          icon: FolderOpen,       exact: false, capability: 'manage_catalog' },
  { href: '/admin/navigation', label: 'إدارة التنقل',     icon: Menu,             exact: false, capability: 'manage_content' },
  { href: '/admin/reviews',    label: 'التقييمات',        icon: MessageSquare,   exact: false, capability: 'manage_catalog' },
  { href: '/admin/coupons',    label: 'الكوبونات',        icon: Tag,              exact: false, capability: 'manage_catalog' },
  { href: '/admin/homepage',   label: 'محتوى المتجر',     icon: Image,            exact: false, capability: 'manage_content' },
  { href: '/admin/shipping',   label: 'شركات الشحن',      icon: Truck,            exact: false, capability: 'manage_content' },
  { href: '/admin/pages',      label: 'الصفحات',          icon: FileText,         exact: false, capability: 'manage_content' },
]

interface AdminSidebarProps {
  open?: boolean
  onClose?: () => void
}

export default function AdminSidebar({ open = false, onClose }: AdminSidebarProps) {
  const pathname = usePathname()
  const { data: session } = useSession()
  const [isMobile, setIsMobile] = useState(false)

  // Detect mobile on client
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 1024)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  // Auto-close on route change
  useEffect(() => {
    onClose?.()
  }, [pathname])

  function isActive(href: string, exact: boolean): boolean {
    if (exact) return pathname === href
    return pathname === href || pathname.startsWith(href + '/') || (pathname.startsWith(href) && pathname.length > href.length && pathname[href.length] === '/')
  }

  async function handleLogout() {
    await signOut({ callbackUrl: '/admin/login' })
  }

  // On mobile: only show when explicitly opened
  // On desktop: always show
  const visible = isMobile ? open : true

  if (!visible) return null

  return (
    <>
      {/* Overlay — mobile only */}
      {isMobile && (
        <div
          className="fixed inset-0 bg-black/60 z-[60]"
          onClick={onClose}
        />
      )}

      <aside
        dir="rtl"
        className="fixed top-0 right-0 h-screen w-[230px] bg-white flex flex-col z-[70] border-l border-outline-variant/30 shadow-ambient"
      >
        {/* Logo + close button */}
        <div className="flex flex-col items-center px-4 pt-4 pb-4 border-b border-outline-variant/20 mb-2 relative">
          {isMobile && (
            <button
              onClick={onClose}
              className="absolute top-2 left-2 h-7 w-7 flex items-center justify-center rounded-lg text-secondary hover:bg-surface-container transition-colors"
              aria-label="إغلاق القائمة"
            >
              <X size={16} />
            </button>
          )}
          <NextImage
            src="/logo.png"
            alt="كزورا Kzora"
            width={120}
            height={72}
            className="h-16 w-auto object-contain"
            priority
          />
          <div className="mt-1.5 flex items-center gap-1.5">
            <span className="h-px w-3 bg-outline-variant/60" />
            <span className="text-[9px] uppercase font-arabic font-bold text-secondary tracking-[0.1em] opacity-65">
              لوحة الإدارة
            </span>
            <span className="h-px w-3 bg-outline-variant/60" />
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-1 space-y-1 scrollbar-hide">
          {NAV_ITEMS.filter((item) => can(session?.user?.role, item.capability)).map((item) => {
            const active = isActive(item.href, item.exact)
            const Icon = item.icon
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[13px] font-arabic font-bold transition-all duration-300 group',
                  active
                    ? 'bg-gradient-to-l from-[#785600] to-[#986D00] text-white shadow-lg shadow-[#785600]/20 translate-x-1'
                    : 'text-secondary hover:bg-[#F5F3F0] hover:text-[#1A1A1A] hover:translate-x-1'
                )}
              >
                <Icon
                  size={18}
                  className={cn('shrink-0 transition-transform duration-300', active ? 'text-white scale-110' : 'text-[#D3C4AF] group-hover:text-primary')}
                />
                <span>{item.label}</span>
                {active && (
                  <div className="mr-auto w-1 h-1 rounded-full bg-white/60 animate-pulse" />
                )}
              </Link>
            )
          })}
        </nav>

        {/* Store Link & Logout */}
        <div className="px-4 pb-6 pt-3 border-t border-outline-variant/40 space-y-1">
          <Link
            href="/"
            target="_blank"
            className="flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-arabic font-bold text-secondary hover:bg-surface-container transition-colors"
          >
            <Menu size={18} className="text-[#D3C4AF]" />
            <span>زيارة المتجر</span>
          </Link>
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-arabic font-bold text-secondary hover:text-error hover:bg-error-container/40 transition-colors duration-150 text-start"
          >
            <LogOut size={18} className="shrink-0 text-error" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </aside>
    </>
  )
}
