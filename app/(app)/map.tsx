import { router } from 'expo-router';
import { MapPageSurface } from '@/components/home/map-page-surface';

export default function MapRoute() {
  return <MapPageSurface onBack={() => router.back()} />;
}
