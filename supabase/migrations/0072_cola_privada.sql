-- Restringir la cola de órdenes a la administración del servidor.
revoke all on net.http_request_queue,net._http_response from public,anon,authenticated;
revoke usage on schema net from public,anon,authenticated;
