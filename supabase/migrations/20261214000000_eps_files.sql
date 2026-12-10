-- EPS files (vector logos from designers and other sign shops) in client
-- requests: allowed in the private client-files bucket, up to 25 MB.

update storage.buckets
   set file_size_limit = 26214400,
       allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'image/heic', 'application/pdf', 'application/postscript']
 where id = 'client-files';

alter table public.intake_files drop constraint if exists intake_files_size_bytes_check;
alter table public.intake_files add constraint intake_files_size_bytes_check check (size_bytes between 1 and 26214400);
