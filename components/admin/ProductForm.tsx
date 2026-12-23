'use client'

import { useState, useEffect, useCallback } from 'react'
import { useForm, useFieldArray, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Plus, Minus, Trash2, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { productSchema, type ProductFormData } from '@/lib/validators'
import { cn, isNewProduct, NEW_TAG_DAYS } from '@/lib/utils'
import { roundTo } from '@/lib/pricing'
import type { ProductFull, Category } from '@/types'
import ImageUploader, { type UploadedImage } from './ImageUploader'
import VideoUploader, { uploadProductVideo, type ProductVideoDraft } from './VideoUploader'

interface ProductFormProps {
  initialData?: ProductFull
  categories: Category[]
  onSuccess: () => void
}

const FIELD_CLASS =
  'w-full rounded-xl border border-outline-variant/50 bg-surface-container px-3 py-2.5 text-sm font-arabic text-on-surface placeholder:text-secondary/60 focus:outline-none focus:border-primary/60 focus:ring-1 focus:ring-primary/20 transition'

const LABEL_CLASS = 'block text-sm font-arabic font-medium text-on-surface-variant mb-1'

const SECTION_CLASS = 'bg-surface-container-lowest rounded-2xl shadow-ambient p-5 flex flex-col gap-4'

const AVAILABLE_SIZES = [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46]

export default function ProductForm({
  initialData,
  categories,
  onSuccess,
}: ProductFormProps) {
  const isEdit = !!initialData

  const [images, setImages] = useState<UploadedImage[]>([])
  const [imagesToDelete, setImagesToDelete] = useState<string[]>([])
  const [video, setVideo] = useState<ProductVideoDraft | null>(null)
  const [videoPosition, setVideoPosition] = useState(0)
  // «جدّده»: restart the 15 days of an expired «وصل حديثاً» on save.
  const [renewNew, setRenewNew] = useState(false)
  const newTagExpired =
    !!initialData && (initialData.tags ?? []).includes('new' as any) &&
    !isNewProduct(initialData.created_at, initialData.new_tag_since)
  const [videoProgress, setVideoProgress] = useState<number | null>(null)

  const {
    register,
    control,
    handleSubmit,
    watch,
    reset,
    setValue,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<ProductFormData>({
    resolver: zodResolver(productSchema),
    defaultValues: {
      name: initialData?.name ?? '',
      description: initialData?.description ?? '',
      category_id: initialData?.category_id ?? null,
      price_syp: initialData?.price_syp ?? 0,
      price_usd: initialData?.price_usd ?? 0,
      discount_price_syp: initialData?.discount_price_syp ?? null,
      discount_price_usd: initialData?.discount_price_usd ?? null,
      mold_type: initialData?.mold_type ?? 'normal',
      stock_status: initialData?.stock_status ?? 'in_stock',
      is_featured: initialData?.is_featured ?? false,
      is_published: initialData ? initialData.is_published : true,
      sort_order: initialData?.sort_order ?? 0,
      sizes: initialData?.sizes?.map(s => (typeof s === 'number' ? { size: s, is_available: true } : s)) ?? [],
      tags: initialData?.tags ?? [],
      colors: initialData?.colors?.map((c) => ({
        name_ar: c.name_ar,
        hex_code: c.hex_code,
        swatch_url: c.swatch_url ?? '',
        is_available: c.is_available ?? true,
      })) ?? [],
      variants: initialData?.variants ?? [],
      multi_discount_enabled: initialData?.multi_discount_enabled ?? false,
      multi_discount_2_items_syp: initialData?.multi_discount_2_items_syp ?? 0,
      multi_discount_2_items_usd: initialData?.multi_discount_2_items_usd ?? 0,
      multi_discount_3_plus_syp: initialData?.multi_discount_3_plus_syp ?? 0,
      multi_discount_3_plus_usd: initialData?.multi_discount_3_plus_usd ?? 0,
    },
  })

  useEffect(() => {
    if (initialData) {
      if (initialData.images) {
        setImages(initialData.images.map(img => ({
          id: img.id,
          url: img.url,
          public_id: img.public_id,
          color_variant: img.color_variant,
          is_main: img.is_main,
          isLocal: false
        })))
      }
      setVideo(initialData.video_url ? {
        url: initialData.video_url,
        public_id: initialData.video_public_id ?? '',
        duration: initialData.video_duration ?? null,
      } : null)
      setVideoPosition(initialData.video_position ?? 0)
      reset({
        name: initialData.name,
        description: initialData.description,
        category_id: initialData.category_id,
        price_syp: initialData.price_syp,
        price_usd: initialData.price_usd,
        discount_price_syp: initialData.discount_price_syp,
        discount_price_usd: initialData.discount_price_usd,
        mold_type: initialData.mold_type,
        stock_status: initialData.stock_status,
        is_featured: initialData.is_featured,
        is_published: initialData.is_published,
        sort_order: initialData.sort_order,
        sizes: initialData.sizes?.map(s => (typeof s === 'number' ? { size: s, is_available: true } : s)) ?? [],
        tags: initialData.tags,
        colors: initialData.colors?.map(c => ({
          name_ar: c.name_ar,
          hex_code: c.hex_code,
          swatch_url: c.swatch_url || '',
          is_available: c.is_available ?? true,
        })) || [],
        variants: initialData.variants || [],
        multi_discount_enabled: initialData.multi_discount_enabled ?? false,
        multi_discount_2_items_syp: initialData.multi_discount_2_items_syp ?? 0,
        multi_discount_2_items_usd: initialData.multi_discount_2_items_usd ?? 0,
        multi_discount_3_plus_syp: initialData.multi_discount_3_plus_syp ?? 0,
        multi_discount_3_plus_usd: initialData.multi_discount_3_plus_usd ?? 0,
      })
    }
  }, [initialData, reset])

  const { fields: colorFields, append: appendColor, remove: removeColor } = useFieldArray({
    control,
    name: 'colors',
  })

  // Saved dollar rate (الأسعار والعملة) — only to offer «احسب الليرة»; never applied by itself.
  const [usdRate, setUsdRate] = useState<{ rate: number; rounding: number } | null>(null)
  useEffect(() => {
    fetch('/api/homepage/settings', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        const rate = Number(d?.settings?.usd_rate)
        if (rate > 0) setUsdRate({ rate, rounding: Number(d.settings.syp_rounding) || 10 })
      })
      .catch(() => {})
  }, [])
  function fillSypFromUsd() {
    if (!usdRate) return
    const usd = Number(getValues('price_usd'))
    if (!(usd > 0)) { toast.error('اكتب السعر بالدولار أولاً'); return }
    setValue('price_syp', roundTo(usd * usdRate.rate, usdRate.rounding), { shouldDirty: true })
    const dUsd = Number(getValues('discount_price_usd'))
    if (dUsd > 0) setValue('discount_price_syp', roundTo(dUsd * usdRate.rate, usdRate.rounding), { shouldDirty: true })
    toast.success('حُسب السعر بالليرة. راجعه ثم احفظ المنتج.')
  }

  const watchedColors = watch('colors')
  const watchedSizes = watch('sizes')
  const watchedVariants = watch('variants') || []
  const colorOptions = watchedColors
    .filter(c => c.name_ar.trim() !== '')
    .map(c => ({ label: c.name_ar.trim(), value: c.name_ar.trim() }))

  // Sync variants with selected colors and sizes
  useEffect(() => {
    const validColors = colorOptions.map(c => c.value)
    const validSizes = (watchedSizes || []).map(s => s.size)
    const newCombinations: { color: string, size: number, quantity: number }[] = []

    const cList = validColors.length > 0 ? validColors : ['']
    const sList = validSizes.length > 0 ? validSizes : [0]

    const currentVariants = getValues('variants') || []

    cList.forEach(color => {
      sList.forEach(size => {
        // Find existing quantity
        const existing = currentVariants.find((v: any) => v.color?.trim() === color?.trim() && v.size === size)
        newCombinations.push({
          color: color.trim(),
          size,
          quantity: existing ? (existing.quantity ?? 0) : 0
        })
      })
    })

    // Update only if different to prevent infinite loops
    const differs = newCombinations.length !== currentVariants.length || 
      newCombinations.some((nc, i) => nc.color !== currentVariants[i]?.color || nc.size !== currentVariants[i]?.size)

    if (differs) {
      setValue('variants', newCombinations)
    }
  }, [JSON.stringify(colorOptions), JSON.stringify(watchedSizes), setValue, getValues])

  const handleImageSetMain = useCallback((id: string) => {
    setImages(prev => prev.map(img => ({
      ...img,
      is_main: img.id === id
    })))
  }, [])

  const handleImageColorChange = useCallback((id: string, color: string | null) => {
    setImages(prev => prev.map(img => img.id === id ? { ...img, color_variant: color } : img))
  }, [])

  const handleImageRemove = useCallback((id: string) => {
    setImages(prev => {
      const imgToRemove = prev.find(img => img.id === id)
      if (imgToRemove && !imgToRemove.isLocal && imgToRemove.public_id) {
        // Delete immediately from Cloudinary
        fetch('/api/images/delete', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ public_id: imgToRemove.public_id })
        }).catch(err => console.error('Failed to delete image', err))
      }
      if (imgToRemove?.isLocal && imgToRemove.url) URL.revokeObjectURL(imgToRemove.url)
      
      const filtered = prev.filter(img => img.id !== id)
      if (imgToRemove?.is_main && filtered.length > 0) {
        filtered[0].is_main = true
      }
      return filtered
    })
  }, [])

  const handleImageAdd = useCallback((files: File[]) => {
    const autoColor = colorOptions.length === 1 ? colorOptions[0].value : undefined
    setImages(prev => {
      const newImgs: UploadedImage[] = files.map((file, i) => ({
        id: Math.random().toString(36).substring(7),
        file,
        url: URL.createObjectURL(file),
        public_id: '',
        is_main: prev.length === 0 && i === 0,
        isLocal: true,
        color_variant: autoColor ?? null,
      }))
      return [...prev, ...newImgs]
    })
  }, [colorOptions])

  const handleVideoPick = useCallback((next: ProductVideoDraft) => {
    setVideo(prev => {
      if (prev?.isLocal) URL.revokeObjectURL(prev.url)
      return next
    })
  }, [])

  const handleVideoRemove = useCallback(() => {
    setVideo(prev => {
      if (prev?.isLocal) URL.revokeObjectURL(prev.url)
      return null
    })
  }, [])

  async function onSubmit(data: ProductFormData) {
    try {
      // Upload a newly picked video first (straight to Cloudinary). The old one, if any,
      // is deleted by the server only after the product saves.
      let finalVideo = video
      if (video?.isLocal && video.file) {
        setVideoProgress(0)
        try {
          const uploaded = await uploadProductVideo(video.file, setVideoProgress)
          URL.revokeObjectURL(video.url)
          finalVideo = { ...uploaded, duration: uploaded.duration ?? video.duration }
          setVideo(finalVideo) // so a retry after a failed save doesn't upload it again
        } finally {
          setVideoProgress(null)
        }
      }
      const videoChanged =
        (finalVideo?.url ?? null) !== (initialData?.video_url ?? null) ||
        (finalVideo !== null && videoPosition !== (initialData?.video_position ?? 0))

      const updatedImages = await Promise.all(
        images.map(async (img) => {
          if (!img.isLocal || !img.file) return img
          const formData = new FormData()
          formData.append('file', img.file)
          formData.append('folder', 'products')
          const uploadRes = await fetch('/api/images/upload', {
            method: 'POST',
            body: formData,
          })
          if (!uploadRes.ok) {
            const errorData = await uploadRes.json().catch(() => ({}))
            throw new Error(errorData.details || errorData.error || 'فشل رفع إحدى الصور')
          }
          const uploadData = await uploadRes.json()
          return { ...img, url: uploadData.url, public_id: uploadData.public_id, isLocal: false }
        })
      )



      // Automatically set status to out_of_stock if all variant quantities are 0
      const variants = data.variants || []
      let finalStockStatus = data.stock_status
      
      const hasVariants = variants.length > 0
      const allZero = hasVariants && variants.every(v => (v.quantity ?? 0) <= 0)
      
      if (allZero) {
        finalStockStatus = 'out_of_stock'
      }

    // Build a snapshot of the quantities that were loaded into this form.
    // The server reconciles against this so that any sale that happened while the
    // form was open is never silently overwritten (see PUT /api/products/[id]).
    const originalQtyMap = new Map(
      (initialData?.variants ?? []).map((v: any) => [
        `${(v.color || '').trim()}|${v.size || 0}`,
        v.quantity ?? 0,
      ])
    )

    const payload = {
        ...data,
        colors: (data.colors || []).map(c => ({ ...c, name_ar: c.name_ar.trim() })),
        variants: (data.variants || []).map(v => {
          const key = `${(v.color || '').trim()}|${v.size || 0}`
          return {
            ...v,
            color: v.color?.trim(),
            // null = a combo that didn't exist when the form loaded (brand new)
            original_quantity: originalQtyMap.has(key) ? originalQtyMap.get(key) : null,
          }
        }),
        stock_status: finalStockStatus,
        category_id: data.category_id === '' ? null : data.category_id,
        ...(renewNew ? { renew_new: true } : {}),
        images: updatedImages.map((img: UploadedImage, idx: number) => ({
          url: img.url,
          public_id: img.public_id,
          display_order: idx,
          color_variant: img.color_variant ? img.color_variant.trim() : null,
          is_main: img.is_main
        })),
        // Sent only when the video changed, so ordinary saves never touch the video columns
        ...(videoChanged ? {
          video_url:       finalVideo?.url ?? null,
          video_public_id: finalVideo?.public_id || null,
          video_duration:  finalVideo?.duration ?? null,
          video_position:  videoPosition,
        } : {}),
      }

      const url = isEdit ? `/api/products/${initialData!.id}` : '/api/products'
      const res = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({} as any))
        // 409 = the stock changed (a sale happened) while this form was open.
        // We refuse to overwrite it; show the admin exactly what changed.
        if (res.status === 409 && Array.isArray(errData.conflicts) && errData.conflicts.length > 0) {
          const lines = errData.conflicts
            .map((c: any) => `• ${c.color || ''} مقاس ${c.size}: كان ${c.snapshot}، صار ${c.current} (بيع جديد)`)
            .join('\n')
          toast.error(
            `تغيّر الجرد أثناء التعديل — تم تجاهل الحفظ لحماية الأرقام:\n${lines}\nرجاءً أعد فتح الصفحة لتشوف الأرقام الحالية ثم عدّل من جديد.`,
            { duration: 9000 }
          )
          return
        }
        throw new Error(errData.error || 'حدث خطأ أثناء الحفظ')
      }
      onSuccess()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'حدث خطأ')
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} dir="rtl" className="flex flex-col gap-5 pb-24 md:pb-5">
      <section className={cn(SECTION_CLASS, 'max-sm:p-4')}>
        <h2 className="text-base font-arabic font-semibold">المعلومات الأساسية</h2>
        <div className="space-y-4">
          <div>
            <label className={LABEL_CLASS}>اسم المنتج *</label>
            <input type="text" {...register('name')} className={FIELD_CLASS} />
            {errors.name && <p className="mt-1 text-xs text-error">{errors.name.message}</p>}
          </div>
          <div>
            <label className={LABEL_CLASS}>الوصف *</label>
            <textarea rows={4} {...register('description')} className={cn(FIELD_CLASS, 'resize-y')} />
          </div>
        </div>
      </section>

      <section className={cn(SECTION_CLASS, 'max-sm:p-4')}>
        <h2 className="text-base font-arabic font-semibold">القسم والأسعار</h2>
        <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 md:grid-cols-3 gap-4">
          <div className="xs:col-span-2 md:col-span-1">
            <label className={LABEL_CLASS}>القسم</label>
            <select {...register('category_id')} className={FIELD_CLASS}>
              <option value="">— بدون قسم —</option>
              {categories.map(cat => <option key={cat.id} value={cat.id}>{cat.name_ar}</option>)}
            </select>
          </div>
          <div>
            <label className={LABEL_CLASS}>الحالة</label>
            <select {...register('stock_status')} className={FIELD_CLASS}>
              <option value="in_stock">متوفر</option>
              <option value="low_stock">كمية محدودة</option>
              <option value="out_of_stock">نفذت الكمية</option>
            </select>
            <p className="text-[10px] font-arabic text-secondary mt-1 leading-relaxed">
              تُحسب تلقائياً من الكميات: ١٠ قطع أو أقل ← «كمية محدودة»، وصفر ← «نفذت الكمية».
            </p>
          </div>
          <div>
            <label className={LABEL_CLASS}>القالب (المقاس)</label>
            <select {...register('mold_type')} className={FIELD_CLASS}>
              <option value="normal">طبيعي (نظامي)</option>
              <option value="chinese">ضيّق (أصغر)</option>
              <option value="wide">واسع (أكبر)</option>
            </select>
          </div>
          <div>
            <label className={LABEL_CLASS}>السعر الأصلي (ليرة) *</label>
            <input type="number" {...register('price_syp', { valueAsNumber: true })} className={cn(FIELD_CLASS, 'font-bold tabular-nums')} />
          </div>
          <div>
            <label className={LABEL_CLASS}>السعر الأصلي ($) *</label>
            <input type="number" step="0.01" {...register('price_usd', { valueAsNumber: true })} className={cn(FIELD_CLASS, 'font-bold tabular-nums')} />
          </div>
          <div>
            <label className={LABEL_CLASS}>
              سعر التخفيض (ليرة) <span className="text-[10px] text-emerald-600 font-normal">(اختياري - للشطب)</span>
            </label>
            <input
              type="number"
              placeholder="اتركه فارغاً إن لم يوجد خصم"
              {...register('discount_price_syp', {
                setValueAs: v => (v === '' || v === null || isNaN(v) ? null : Number(v))
              })}
              className={cn(FIELD_CLASS, 'font-bold tabular-nums text-emerald-600 focus:border-emerald-500')}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>
              سعر التخفيض ($) <span className="text-[10px] text-emerald-600 font-normal">(اختياري - للشطب)</span>
            </label>
            <input
              type="number"
              step="0.01"
              placeholder="اتركه فارغاً إن لم يوجد خصم"
              {...register('discount_price_usd', {
                setValueAs: v => (v === '' || v === null || isNaN(v) ? null : Number(v))
              })}
              className={cn(FIELD_CLASS, 'font-bold tabular-nums text-emerald-600 focus:border-emerald-500')}
            />
          </div>
        </div>
        {usdRate && (
          <button type="button" onClick={fillSypFromUsd} className="self-start text-xs font-arabic font-bold text-primary hover:underline">
            احسب السعر بالليرة من الدولار (الدولار = {usdRate.rate} ليرة)
          </button>
        )}
      </section>

      <section className={cn(SECTION_CLASS, 'max-sm:p-4')}>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-arabic font-semibold">الألوان المتاحة</h2>
          <button type="button" onClick={() => appendColor({ name_ar: '', hex_code: '#000000', swatch_url: '', swatch_public_id: '', is_available: true })} className="text-primary text-sm flex items-center gap-1 font-bold">
            <Plus size={16} /> إضافة لون
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {colorFields.map((field, index) => (
            <div key={field.id} className="flex flex-col gap-2 p-3 rounded-2xl bg-surface-container border border-outline-variant/30">
              <div className="flex gap-3 items-center">
                <input type="text" placeholder="اسم اللون" {...register(`colors.${index}.name_ar`)} className={FIELD_CLASS} />
                <Controller control={control} name={`colors.${index}.hex_code`} render={({ field: f }) => (
                  <div className="relative h-10 w-12 shrink-0 rounded-xl overflow-hidden border border-outline-variant/30">
                    <input type="color" {...f} className="absolute inset-0 h-[150%] w-[150%] -translate-x-1/4 -translate-y-1/4 cursor-pointer" />
                  </div>
                )} />
                <button type="button" onClick={() => removeColor(index)} className="w-10 h-10 shrink-0 flex items-center justify-center rounded-xl bg-error/10 text-error hover:bg-error/20 transition-colors">
                  <Trash2 size={18} />
                </button>
              </div>
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-arabic text-secondary font-medium">متوفر حالياً؟</span>
                <Controller
                  control={control}
                  name={`colors.${index}.is_available`}
                  render={({ field: f }) => (
                    <button
                      type="button"
                      onClick={() => f.onChange(!f.value)}
                      className={cn(
                        'relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200',
                        f.value ? 'bg-primary' : 'bg-surface-container-high'
                      )}
                    >
                      <span className={cn(
                        'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200',
                        f.value ? 'translate-x-5' : 'translate-x-0.5'
                      )} />
                    </button>
                  )}
                />
              </div>
            </div>
          ))}
          {colorFields.length === 0 && (
            <div className="col-span-full py-6 text-center border-2 border-dashed border-outline-variant/30 rounded-2xl">
              <p className="text-sm font-arabic text-secondary">لا توجد ألوان مضافة حالياً</p>
            </div>
          )}
        </div>
      </section>

      <section className={cn(SECTION_CLASS, 'max-sm:p-4')}>
        <h2 className="text-base font-arabic font-semibold">المقاسات المتاحة *</h2>
        <Controller
          control={control}
          name="sizes"
          render={({ field }) => (
            <div className="grid grid-cols-4 xs:grid-cols-5 sm:grid-cols-6 lg:grid-cols-11 gap-2">
              {AVAILABLE_SIZES.map(size => {
                const selected = field.value?.some((s: any) => s.size === size)
                return (
                  <div key={size} className="flex flex-col items-center gap-1.5">
                    <button
                      key={size}
                      type="button"
                      onClick={() => {
                        const current = field.value || []
                        const exists = current.find((s: any) => s.size === size)
                        if (exists) {
                          field.onChange(current.filter((s: any) => s.size !== size))
                        } else {
                          field.onChange([...current, { size, is_available: true }])
                        }
                      }}
                      className={cn(
                        'w-full h-11 rounded-xl text-sm font-arabic font-bold transition-all border-2 tabular-nums',
                        selected
                          ? 'bg-primary text-white border-primary shadow-md shadow-primary/20'
                          : 'bg-surface-container text-secondary border-outline-variant/30 hover:border-primary/30'
                      )}
                    >
                      {size}
                    </button>
                    {selected && (
                      <button
                        type="button"
                        onClick={() => {
                          const current = field.value || []
                          field.onChange(current.map((s: any) => s.size === size ? { ...s, is_available: !s.is_available } : s))
                        }}
                        className={cn(
                          'px-2 py-0.5 rounded-full text-[9px] font-arabic font-bold border transition-colors truncate w-full text-center',
                          field.value?.find((s: any) => s.size === size)?.is_available
                            ? 'bg-success/10 text-success border-success/20'
                            : 'bg-error/10 text-error border-error/20'
                        )}
                      >
                        {field.value?.find((s: any) => s.size === size)?.is_available ? 'متوفر' : 'غير متوفر'}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        />
        {errors.sizes && (
          <p className="text-xs font-arabic text-error mt-2">{errors.sizes.message as string}</p>
        )}
      </section>

      <section className={cn(SECTION_CLASS, 'max-sm:p-4')}>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-base font-arabic font-semibold">إدارة المخزون (الكميات)</h2>
            <p className="text-xs font-arabic text-secondary mt-0.5">أدخل الكمية المتاحة لكل مقاس ولون بدقة.</p>
          </div>
          <div className="bg-[#bfa15f]/10 text-[#785600] px-3.5 py-1.5 rounded-xl border border-[#bfa15f]/20 text-xs font-arabic font-bold flex items-center gap-1.5 shadow-sm shrink-0">
            <span>إجمالي كمية الموديل:</span>
            <span className="text-sm font-black text-primary font-label tabular-nums">
              {watchedVariants.reduce((sum: number, v: any) => sum + (Number(v.quantity) || 0), 0)}
            </span>
            <span>قطعة</span>
          </div>
        </div>
        
        {(() => {
          const validColors = colorOptions.length > 0 ? colorOptions : [{ label: 'أساسي', value: '' }]
          const validSizes = (watchedSizes || []).map(s => s.size)

          if (validSizes.length === 0 && validColors[0].value === '') {
             return (
               <div className="py-8 text-center border-2 border-dashed border-outline-variant/30 rounded-2xl">
                 <p className="text-sm font-arabic text-secondary italic">يرجى إضافة مقاس أو لون أولاً لتتمكن من تحديد الكميات.</p>
               </div>
             )
          }

          return (
            <div className="flex flex-col gap-6">
              {/* Global Quick Entry for ALL colors and sizes */}
              {validSizes.length > 0 && validColors.length > 0 && (
                <div className="bg-tertiary/5 border border-tertiary/10 p-4 rounded-2xl flex flex-col gap-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-1.5 h-6 bg-tertiary rounded-full" />
                      <div className="flex flex-col">
                        <span className="text-sm font-arabic font-bold text-on-surface">الإدخال السريع الشامل</span>
                        <span className="text-[10px] font-arabic text-secondary">أدخل الكمية لكل مقاس وسيتم تطبيق التوزيعة على جميع الألوان تلقائياً</span>
                      </div>
                    </div>
                  </div>
                  
                  <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3 pt-2">
                    {validSizes.map(size => (
                      <div key={`global-${size}`} className="flex flex-col gap-1.5 bg-white p-2 rounded-xl border border-tertiary/20 shadow-sm">
                        <label className="text-[10px] font-arabic font-bold text-tertiary px-1 text-center">مقاس {size}</label>
                        <input
                          type="number"
                          min="0"
                          placeholder="الكمية"
                          onChange={(e) => {
                            const val = parseInt(e.target.value)
                            if (!isNaN(val)) {
                              // Apply this size's quantity to ALL colors for this specific size
                              validColors.forEach(color => {
                                const variantIdx = (getValues('variants') || []).findIndex(
                                  (v: any) => v.color === color.value && v.size === size
                                )
                                if (variantIdx !== -1) {
                                  setValue(`variants.${variantIdx}.quantity`, val, { shouldDirty: true, shouldValidate: true })
                                }
                              })
                            }
                          }}
                          className="w-full bg-surface-container-lowest border-none rounded-lg text-sm font-bold text-center text-on-surface focus:ring-2 focus:ring-tertiary/30 outline-none"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {validColors.map((color) => (
                <div key={color.value} className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
                    <div className="flex items-center gap-2">
                      <div className="w-1.5 h-4 bg-primary rounded-full" />
                      <h3 className="text-sm font-arabic font-bold text-on-surface">
                        اللون: {color.label || <span className="text-secondary/40 italic">أساسي</span>}
                      </h3>
                    </div>
                    {validSizes.length > 0 && (
                      <div className="flex items-center gap-2 bg-primary/5 border border-primary/10 px-3 py-1.5 rounded-xl">
                        <span className="text-[10px] font-arabic font-bold text-primary">الإدخال السريع (لهذا اللون):</span>
                        <input
                          type="number"
                          min="0"
                          placeholder="الكمية"
                          onChange={(e) => {
                            const val = parseInt(e.target.value)
                            if (!isNaN(val)) {
                              validSizes.forEach(size => {
                                const variantIdx = (getValues('variants') || []).findIndex(
                                  (v: any) => v.color === color.value && v.size === size
                                )
                                if (variantIdx !== -1) {
                                  setValue(`variants.${variantIdx}.quantity`, val, { shouldDirty: true, shouldValidate: true })
                                }
                              })
                            }
                          }}
                          className="w-16 bg-white border border-primary/20 rounded-lg px-2 py-1 text-xs font-bold text-on-surface focus:ring-2 focus:ring-primary/20 outline-none"
                        />
                      </div>
                    )}
                  </div>
                  
                  {/* Sizes Grid */}
                  <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
                    {validSizes.map(size => {
                      const variantIdx = (getValues('variants') || []).findIndex(
                        (v: any) => v.color === color.value && v.size === size
                      )
                      
                      if (variantIdx === -1) return null

                      return (
                        <div key={size} className="flex flex-col gap-1.5">
                          <label className="text-[10px] font-arabic font-bold text-secondary/70 px-1">
                            المقاس {size}
                            {(watch(`variants.${variantIdx}.quantity`) || 0) < 0 && (
                              <span className="text-[#BA1A1A]"> · ناقص {Math.abs(watch(`variants.${variantIdx}.quantity`) || 0)} (أضف الواصل بزر +)</span>
                            )}
                          </label>
                          <div className={cn(
                            'flex items-center bg-white rounded-xl border border-outline-variant/40 shadow-sm overflow-hidden',
                            'focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/10 transition-all',
                            (watch(`variants.${variantIdx}.quantity`) || 0) === 0 && 'bg-surface-container-lowest'
                          )}>
                            <button
                              type="button"
                              aria-label="إنقاص"
                              onClick={() => {
                                const current = Number(getValues(`variants.${variantIdx}.quantity`)) || 0
                                setValue(`variants.${variantIdx}.quantity`, Math.max(0, current - 1), { shouldDirty: true, shouldValidate: true })
                              }}
                              className="w-8 h-11 flex items-center justify-center text-primary hover:bg-primary/10 active:bg-primary/20 disabled:opacity-30 transition shrink-0"
                              disabled={(watch(`variants.${variantIdx}.quantity`) || 0) <= 0}
                            >
                              <Minus size={14} strokeWidth={2.5} />
                            </button>
                            <input
                              type="number"
                              {...register(`variants.${variantIdx}.quantity`, { valueAsNumber: true })}
                              className={cn(
                                'w-full min-w-0 text-center bg-transparent px-1 py-3 text-sm font-bold tabular-nums outline-none border-none',
                                '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none',
                                (watch(`variants.${variantIdx}.quantity`) || 0) === 0 ? 'text-secondary/40' : 'text-on-surface'
                              )}
                            />
                            <button
                              type="button"
                              aria-label="زيادة"
                              onClick={() => {
                                const current = Number(getValues(`variants.${variantIdx}.quantity`)) || 0
                                setValue(`variants.${variantIdx}.quantity`, current + 1, { shouldDirty: true, shouldValidate: true })
                              }}
                              className="w-8 h-11 flex items-center justify-center text-primary hover:bg-primary/10 active:bg-primary/20 transition shrink-0"
                            >
                              <Plus size={14} strokeWidth={2.5} />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                    
                    {validSizes.length === 0 && (() => {
                       const variantIdx = (getValues('variants') || []).findIndex(
                         (v: any) => v.color === color.value && (v.size === 0 || v.size === null)
                       )
                       if (variantIdx === -1) return null
                       return (
                          <div className="col-span-full">
                            <label className="text-sm font-arabic font-bold text-secondary mb-1.5 block">
                              الكمية الإجمالية لهذا اللون
                              {(watch(`variants.${variantIdx}.quantity`) || 0) < 0 && (
                                <span className="text-[#BA1A1A]"> · ناقص {Math.abs(watch(`variants.${variantIdx}.quantity`) || 0)} (أضف الواصل بزر +)</span>
                              )}
                            </label>
                            <div className={cn(
                              'flex items-center bg-white rounded-xl border border-outline-variant/50 shadow-sm overflow-hidden h-14',
                              'focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/10 transition-all'
                            )}>
                              <button
                                type="button"
                                aria-label="إنقاص"
                                onClick={() => {
                                  const current = Number(getValues(`variants.${variantIdx}.quantity`)) || 0
                                  setValue(`variants.${variantIdx}.quantity`, Math.max(0, current - 1), { shouldDirty: true, shouldValidate: true })
                                }}
                                className="w-12 h-full flex items-center justify-center text-primary hover:bg-primary/10 active:bg-primary/20 disabled:opacity-30 transition shrink-0"
                                disabled={(watch(`variants.${variantIdx}.quantity`) || 0) <= 0}
                              >
                                <Minus size={18} strokeWidth={2.5} />
                              </button>
                              <input
                                type="number"
                                {...register(`variants.${variantIdx}.quantity`, { valueAsNumber: true })}
                                className={cn(
                                  'w-full min-w-0 text-center bg-transparent text-lg font-bold tabular-nums outline-none border-none text-on-surface',
                                  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none'
                                )}
                              />
                              <button
                                type="button"
                                aria-label="زيادة"
                                onClick={() => {
                                  const current = Number(getValues(`variants.${variantIdx}.quantity`)) || 0
                                  setValue(`variants.${variantIdx}.quantity`, current + 1, { shouldDirty: true, shouldValidate: true })
                                }}
                                className="w-12 h-full flex items-center justify-center text-primary hover:bg-primary/10 active:bg-primary/20 transition shrink-0"
                              >
                                <Plus size={18} strokeWidth={2.5} />
                              </button>
                            </div>
                          </div>
                       )
                    })()}
                  </div>
                </div>
              ))}
            </div>
          )
        })()}
      </section>

      <section className={cn(SECTION_CLASS, 'max-sm:p-4')}>
        <h2 className="text-base font-arabic font-semibold">صور المنتج</h2>
        <ImageUploader
          images={images}
          onAddFiles={handleImageAdd}
          onRemoveImage={handleImageRemove}
          onColorChange={handleImageColorChange}
          onSetMain={handleImageSetMain}
          colorOptions={colorOptions}
        />
      </section>

      <section className={cn(SECTION_CLASS, 'max-sm:p-4')}>
        <div>
          <h2 className="text-base font-arabic font-semibold">فيديو المنتج <span className="text-xs font-normal text-secondary">(اختياري)</span></h2>
          <p className="text-xs font-arabic text-secondary mt-0.5">مقطع قصير يعمل تلقائياً بدون صوت في معرض صور المنتج.</p>
        </div>
        <VideoUploader
          video={video}
          position={videoPosition}
          uploadProgress={videoProgress}
          onPick={handleVideoPick}
          onRemove={handleVideoRemove}
          onPositionChange={setVideoPosition}
        />
      </section>

      <section className={cn(SECTION_CLASS, 'max-sm:p-4')}>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-arabic font-semibold flex items-center gap-2">
            <span className="text-lg">🔥</span>
            حسم تعدد القطع
          </h2>
          <Controller
            control={control}
            name="multi_discount_enabled"
            render={({ field }) => (
              <button
                type="button"
                role="switch"
                aria-checked={field.value}
                onClick={() => field.onChange(!field.value)}
                className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200', field.value ? 'bg-[#2E7D32]' : 'bg-outline-variant')}
              >
                <span className={cn('absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200', field.value ? 'translate-x-6' : 'translate-x-1')} />
              </button>
            )}
          />
        </div>
        {watch('multi_discount_enabled') && (
          <div className="space-y-4 animate-in fade-in slide-in-from-top-2 duration-300">
            <p className="text-xs font-arabic text-secondary">حسم يُطبق تلقائياً عند شراء عدة قطع من هذا المنتج.</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-2xl bg-surface-container border border-outline-variant/30 space-y-3">
                <p className="text-[11px] font-arabic font-bold text-[#2E7D32] uppercase tracking-wider">عند شراء قطعتين</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-arabic text-secondary">ل.س</label>
                    <input
                      type="number"
                      min={0}
                      {...register('multi_discount_2_items_syp', { valueAsNumber: true })}
                      className={cn(FIELD_CLASS, 'tabular-nums')}
                    />
                    {errors.multi_discount_2_items_syp && (
                      <p className="text-xs font-arabic text-error">{errors.multi_discount_2_items_syp.message}</p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-arabic text-secondary">$</label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      {...register('multi_discount_2_items_usd', { valueAsNumber: true })}
                      className={cn(FIELD_CLASS, 'tabular-nums')}
                    />
                    {errors.multi_discount_2_items_usd && (
                      <p className="text-xs font-arabic text-error">{errors.multi_discount_2_items_usd.message}</p>
                    )}
                  </div>
                </div>
              </div>
              <div className="p-4 rounded-2xl bg-surface-container border border-outline-variant/30 space-y-3">
                <p className="text-[11px] font-arabic font-bold text-[#2E7D32] uppercase tracking-wider">عند شراء 3 قطع أو أكثر</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-arabic text-secondary">ل.س</label>
                    <input
                      type="number"
                      min={0}
                      {...register('multi_discount_3_plus_syp', { valueAsNumber: true })}
                      className={cn(FIELD_CLASS, 'tabular-nums')}
                    />
                    {errors.multi_discount_3_plus_syp && (
                      <p className="text-xs font-arabic text-error">{errors.multi_discount_3_plus_syp.message}</p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-arabic text-secondary">$</label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      {...register('multi_discount_3_plus_usd', { valueAsNumber: true })}
                      className={cn(FIELD_CLASS, 'tabular-nums')}
                    />
                    {errors.multi_discount_3_plus_usd && (
                      <p className="text-xs font-arabic text-error">{errors.multi_discount_3_plus_usd.message}</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      <section className={cn(SECTION_CLASS, 'max-sm:p-4')}>
        <h2 className="text-base font-arabic font-semibold">إعدادات العرض</h2>

        <div className="space-y-6">
          {/* Tags — homepage sections */}
          <div>
            <p className={cn(LABEL_CLASS, 'mb-3')}>الأقسام التي يظهر فيها في الصفحة الرئيسية</p>
            <Controller
              control={control}
              name="tags"
              render={({ field }) => (
                <div className="flex flex-col gap-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {([
                    { value: 'new',         label: 'وصل حديثاً',    color: 'bg-blue-50 border-blue-300 text-blue-700 data-[on=true]:bg-blue-600 data-[on=true]:text-white data-[on=true]:border-blue-600' },
                    { value: 'best_seller', label: 'الأكثر مبيعاً', color: 'bg-amber-50 border-amber-300 text-amber-700 data-[on=true]:bg-amber-600 data-[on=true]:text-white data-[on=true]:border-amber-600' },
                    { value: 'on_sale',     label: 'عروض حصرية',    color: 'bg-red-50 border-red-300 text-red-700 data-[on=true]:bg-red-600 data-[on=true]:text-white data-[on=true]:border-red-600' },
                  ] as const).map(tag => {
                    const active = field.value?.includes(tag.value)
                    return (
                      <button
                        key={tag.value}
                        type="button"
                        data-on={active}
                        onClick={() => {
                          const current = field.value ?? []
                          if (active) {
                            field.onChange(current.filter((t: string) => t !== tag.value))
                          } else {
                            field.onChange([...current, tag.value])
                          }
                        }}
                        className={cn('h-12 px-4 rounded-2xl text-sm font-arabic font-bold border-2 transition-all shadow-sm', tag.color)}
                      >
                        {tag.label}
                      </button>
                    )
                  })}
                  </div>
                  <p className="text-[11px] font-arabic text-secondary leading-relaxed">
                    «وصل حديثاً» يظهر للزبائن {NEW_TAG_DAYS} يوماً من يوم تفعيله، ثم يختفي وحده. وتفعيله يرفع الموديل إلى أول القائمة.
                  </p>
                  {newTagExpired && field.value?.includes('new') && (
                    <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-arabic text-amber-900">
                      <span className="flex-1 min-w-[180px] leading-relaxed">
                        انتهت مدة «وصل حديثاً» لهذا المنتج، فلا يراه الزبائن جديداً الآن.
                      </span>
                      <button
                        type="button"
                        onClick={() => setRenewNew(!renewNew)}
                        className={cn(
                          'px-3 py-1.5 rounded-lg font-bold border transition',
                          renewNew ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-amber-300 hover:bg-amber-100'
                        )}
                      >
                        {renewNew ? `✓ سيتجدد ${NEW_TAG_DAYS} يوماً عند الحفظ` : `جدّده ${NEW_TAG_DAYS} يوماً من اليوم`}
                      </button>
                    </div>
                  )}
                </div>
              )}
            />
          </div>

          {/* is_featured + is_published */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Controller
              control={control}
              name="is_featured"
              render={({ field }) => (
                <label className="flex items-center justify-between p-4 rounded-2xl bg-surface-container cursor-pointer border border-outline-variant/30 hover:border-primary/30 transition-all shadow-sm">
                  <div>
                    <p className="text-sm font-arabic font-bold text-on-surface">منتج مميز</p>
                    <p className="text-[10px] font-arabic text-secondary mt-0.5">يظهر في أبرز مواقع العرض</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={field.value}
                    onClick={() => field.onChange(!field.value)}
                    className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200', field.value ? 'bg-primary' : 'bg-outline-variant')}
                  >
                    <span className={cn('absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200', field.value ? 'translate-x-6' : 'translate-x-1')} />
                  </button>
                </label>
              )}
            />
            <Controller
              control={control}
              name="is_published"
              render={({ field }) => (
                <label className="flex items-center justify-between p-4 rounded-2xl bg-surface-container cursor-pointer border border-outline-variant/30 hover:border-primary/30 transition-all shadow-sm">
                  <div>
                    <p className="text-sm font-arabic font-bold text-on-surface">منشور</p>
                    <p className="text-[10px] font-arabic text-secondary mt-0.5">مرئي للزبائن في المتجر</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={field.value}
                    onClick={() => field.onChange(!field.value)}
                    className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200', field.value ? 'bg-primary' : 'bg-outline-variant')}
                  >
                    <span className={cn('absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200', field.value ? 'translate-x-6' : 'translate-x-1')} />
                  </button>
                </label>
              )}
            />
          </div>
        </div>
      </section>

      {/* Action Bar - Sticky on mobile */}
      <div className="fixed bottom-0 left-0 right-0 p-4 bg-white/90 backdrop-blur-lg border-t border-outline-variant/30 md:static md:bg-transparent md:border-none md:p-0 z-50">
        <div className="max-w-4xl mx-auto flex justify-end">
          <button 
            type="submit" 
            disabled={isSubmitting} 
            className={cn(
              "bg-primary text-white px-10 py-4 rounded-2xl font-arabic font-bold flex items-center justify-center gap-3 shadow-xl shadow-primary/20 transition-all hover:scale-[1.02] active:scale-95",
              "max-md:w-full max-sm:h-14",
              isSubmitting && "opacity-80 cursor-not-allowed"
            )}
          >
            {isSubmitting && <Loader2 size={20} className="animate-spin" />}
            {isEdit ? 'حفظ التعديلات' : 'إضافة المنتج'}
          </button>
        </div>
      </div>
    </form>
  )
}
