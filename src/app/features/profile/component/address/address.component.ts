import {
  Component,
  computed,
  ElementRef,
  inject,
  OnInit,
  PLATFORM_ID,
  signal,
  ViewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { switchMap } from 'rxjs';
import { TranslatePipe } from '@ngx-translate/core';
import type * as Leaflet from 'leaflet';
import { ProfileService } from '../../services/profile.service';

@Component({
  imports: [ReactiveFormsModule, TranslatePipe],
  selector: 'app-address',
  styleUrl: './address.component.css',
  templateUrl: './address.component.html',
})
export class AddressComponent implements OnInit {
  private readonly profileService = inject(ProfileService);
  private readonly FB = inject(FormBuilder);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly http = inject(HttpClient);

  @ViewChild('mapContainer') mapContainer!: ElementRef<HTMLDivElement>;

  private L!: typeof Leaflet;
  private map: Leaflet.Map | null = null;
  private marker: Leaflet.Marker | null = null;

  isLocating = signal(false);
  locationError = signal<string | null>(null);

  address = signal<Address[]>([]);
  editingId = signal<string | null>(null);
  isAddressExist = computed(() => this.address().length >= 1);

  addressForm = this.FB.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    details: ['', [Validators.required, Validators.minLength(3)]],
    phone: ['', [Validators.required, Validators.pattern(/^01[0125][0-9]{8}$/)]],
    city: ['', [Validators.required]],
  });

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      this.showAddress();
    }
  }

  // ================= Map =================
  private async initMap(lat = 30.0444, lng = 31.2357): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;

    try {
      if (!this.L) {
        const mod: any = await import('leaflet');
        this.L = mod.default ?? mod;
      }
      const L = this.L;

      if (this.map) {
        setTimeout(() => this.map!.invalidateSize(), 100);
        return;
      }

      this.map = L.map(this.mapContainer.nativeElement).setView([lat, lng], 13);

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(this.map);

      this.map.on('click', (e: Leaflet.LeafletMouseEvent) => {
        this.setMarker(e.latlng.lat, e.latlng.lng);
      });

      setTimeout(() => this.map!.invalidateSize(), 100);
    } catch (err) {
      console.error('Map init failed:', err);
      this.locationError.set('تعذر تحميل الخريطة');
    }
  }

  private async setMarker(lat: number, lng: number): Promise<void> {
    if (!this.map) await this.initMap(lat, lng);
    if (!this.map || !this.L) return;

    if (this.marker) {
      this.marker.setLatLng([lat, lng]);
    } else {
      const icon = this.L.icon({
        iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
        iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
        shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
        iconSize: [25, 41],
        iconAnchor: [12, 41],
      });
      this.marker = this.L.marker([lat, lng], { icon }).addTo(this.map);
    }
    this.map.setView([lat, lng], 16);
    this.reverseGeocode(lat, lng);
  }

  private reverseGeocode(lat: number, lng: number): void {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=ar&addressdetails=1`;

    this.http.get<any>(url).subscribe({
      next: (res) => {
        const a = res.address ?? {};
        const city = a.city || a.town || a.village || a.state || '';
        const details =
          [a.road, a.neighbourhood || a.suburb, a.house_number]
            .filter(Boolean)
            .join('، ') || res.display_name;

        this.addressForm.patchValue({ city, details });
      },
      error: () => this.locationError.set('تعذر جلب العنوان، اكتبه يدويًا'),
    });
  }

  useMyLocation(): void {
    if (!isPlatformBrowser(this.platformId) || !navigator.geolocation) {
      this.locationError.set('المتصفح لا يدعم تحديد الموقع');
      return;
    }
    this.isLocating.set(true);
    this.locationError.set(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.isLocating.set(false);
        this.setMarker(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        this.isLocating.set(false);
        this.locationError.set('لم نتمكن من الوصول لموقعك، اسمح بالإذن أو اختر من الخريطة');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  // ================= Dialog =================
  openAdd(dialog: HTMLDialogElement): void {
    this.editingId.set(null);
    this.addressForm.reset();
    this.locationError.set(null);
    this.marker?.remove();
    this.marker = null;
    dialog.showModal();
    this.initMap();
  }

  openEdit(item: Address, dialog: HTMLDialogElement): void {
    this.editingId.set(item._id);
    this.locationError.set(null);
    this.marker?.remove();
    this.marker = null;
    this.addressForm.patchValue({
      name: item.name,
      details: item.details,
      phone: item.phone,
      city: item.city,
    });
    dialog.showModal();
    this.initMap();
  }

  // ================= API =================
  submitForm(dialog: HTMLDialogElement): void {
    if (this.addressForm.invalid) {
      this.addressForm.markAllAsTouched();
      return;
    }

    const id = this.editingId();
    const data = this.addressForm.getRawValue();

    // Edit = حذف القديم ثم إضافة الجديد
    const request$ = id
      ? this.profileService
          .RemoveAddress(id)
          .pipe(switchMap(() => this.profileService.AddAddress(data)))
      : this.profileService.AddAddress(data);

    request$.subscribe({
      next: (res) => {
        if (res.status === 'success') {
          this.addressForm.reset();
          this.editingId.set(null);
          dialog.close();
          this.showAddress();
        }
      },
      error: (err) => console.log(err),
    });
  }

  showAddress(): void {
    this.profileService.GetLoggedUserAddresses().subscribe({
      next: (res) => {
        this.address.set(res.data);
      },
      error: (err) => console.log(err),
    });
  }

  delete(id: string): void {
    this.profileService.RemoveAddress(id).subscribe({
      next: (res) => {
        if (res.status === 'success') {
          this.address.update((addresses) =>
            addresses.filter((address) => address._id !== id)
          );
        }
      },
      error: (err) => console.log('Delete Error:', err),
    });
  }
}