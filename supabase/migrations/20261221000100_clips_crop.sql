-- Clips can show part of the picture: a rectangle in fractions of the frame (all four set, or none for the whole frame).
alter table public.guest_clips
  add column crop_x real, add column crop_y real, add column crop_w real, add column crop_h real,
  add constraint guest_clips_crop check (
    num_nonnulls(crop_x, crop_y, crop_w, crop_h) = 0
    or (num_nonnulls(crop_x, crop_y, crop_w, crop_h) = 4 and crop_x >= 0 and crop_y >= 0 and crop_w >= 0.1 and crop_h >= 0.1 and crop_x + crop_w <= 1.001 and crop_y + crop_h <= 1.001)
  );
