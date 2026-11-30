# Migraciones del Sistema de Compras

La base de Compras nace vacía: el primer arranque crea las tablas con `sequelize.sync()`.
Los cambios de esquema sobre tablas que ya existen van acá, como en Costos:
`AAAAMMDDNN-descripcion.mjs`, idempotentes, con `up` y `down`.
