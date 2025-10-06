;; StorageVault.clar

(define-constant ERR-UNAUTHORIZED u3000)
(define-constant ERR-INSUFFICIENT-FUNDS u3001)
(define-constant ERR-FILE-ALREADY-EXISTS u3002)
(define-constant ERR-FILE-NOT-FOUND u3003)
(define-constant ERR-INVALID-FILE-ID u3004)
(define-constant ERR-INVALID-HASH u3005)
(define-constant ERR-INVALID-METADATA u3006)
(define-constant ERR-INVALID-STORAGE-FEE u3007)
(define-constant ERR-VAULT-NOT-ACTIVE u3008)
(define-constant ERR-INVALID-OWNER u3009)
(define-constant ERR-MAX-FILES-EXCEEDED u3010)
(define-constant ERR-INVALID-STATUS u3011)
(define-constant ERR-INVALID-TIMESTAMP u3012)
(define-constant ERR-NOT-OWNER u3013)
(define-constant ERR-INVALID-PAYMENT u3014)
(define-constant ERR-VAULT-ALREADY-EXISTS u3015)

(define-data-var owner principal tx-sender)
(define-data-var vault-status bool true)
(define-data-var max-files uint u1000)
(define-data-var storage-fee uint u100)
(define-data-var next-file-id uint u0)

(define-map files uint {hash: (buff 32), metadata: (string-ascii 256), stored-at: uint, owner: principal})
(define-map file-ids-by-owner principal (list 1000 uint))
(define-map vault-updates uint {updated-at: uint, updater: principal, new-fee: uint})

(define-read-only (get-vault-owner)
  (var-get owner)
)

(define-read-only (get-vault-status)
  (var-get vault-status)
)

(define-read-only (get-max-files)
  (var-get max-files)
)

(define-read-only (get-storage-fee)
  (var-get storage-fee)
)

(define-read-only (get-file (file-id uint))
  (map-get? files file-id)
)

(define-read-only (get-files-by-owner (user principal))
  (map-get? file-ids-by-owner user)
)

(define-read-only (get-vault-update (update-id uint))
  (map-get? vault-updates update-id)
)

(define-private (validate-file-id (id uint))
  (if (> id u0)
    (ok true)
    (err ERR-INVALID-FILE-ID)
  )
)

(define-private (validate-hash (h (buff 32)))
  (if (is-eq (len h) u32)
    (ok true)
    (err ERR-INVALID-HASH)
  )
)

(define-private (validate-metadata (m (string-ascii 256)))
  (if (<= (len m) u256)
    (ok true)
    (err ERR-INVALID-METADATA)
  )
)

(define-private (validate-owner (p principal))
  (if (not (is-eq p tx-sender))
    (err ERR-NOT-OWNER)
    (ok true)
  )
)

(define-private (validate-status)
  (if (var-get vault-status)
    (ok true)
    (err ERR-VAULT-NOT-ACTIVE)
  )
)

(define-private (validate-file-count (user principal))
  (let ((files-list (default-to (list ) (map-get? file-ids-by-owner user))))
    (if (< (len files-list) (var-get max-files))
      (ok true)
      (err ERR-MAX-FILES-EXCEEDED)
    )
  )
)

(define-public (set-storage-fee (new-fee uint))
  (begin
    (asserts! (is-eq tx-sender (var-get owner)) (err ERR-UNAUTHORIZED))
    (asserts! (> new-fee u0) (err ERR-INVALID-STORAGE-FEE))
    (var-set storage-fee new-fee)
    (ok true)
  )
)

(define-public (set-max-files (new-max uint))
  (begin
    (asserts! (is-eq tx-sender (var-get owner)) (err ERR-UNAUTHORIZED))
    (asserts! (> new-max u0) (err ERR-INVALID-UPDATE-PARAM))
    (var-set max-files new-max)
    (ok true)
  )
)

(define-public (toggle-vault-status)
  (begin
    (asserts! (is-eq tx-sender (var-get owner)) (err ERR-UNAUTHORIZED))
    (var-set vault-status (not (var-get vault-status)))
    (ok (var-get vault-status))
  )
)

(define-public (store-file (hash (buff 32)) (metadata (string-ascii 256)))
  (let
    (
      (caller tx-sender)
      (file-id (var-get next-file-id))
      (current-files (default-to (list ) (map-get? file-ids-by-owner caller)))
    )
    (try! (validate-status))
    (try! (validate-owner caller))
    (try! (validate-hash hash))
    (try! (validate-metadata metadata))
    (try! (validate-file-count caller))
    (asserts! (is-none (map-get? files file-id)) (err ERR-FILE-ALREADY-EXISTS))
    (try! (contract-call? .PaymentGateway pay-storage-fee (var-get storage-fee)))
    (map-set files file-id {hash: hash, metadata: metadata, stored-at: block-height, owner: caller})
    (map-set file-ids-by-owner caller (append current-files file-id))
    (var-set next-file-id (+ file-id u1))
    (print { event: "file-stored", id: file-id })
    (ok file-id)
  )
)

(define-public (update-file (file-id uint) (new-hash (buff 32)) (new-metadata (string-ascii 256)))
  (let
    (
      (caller tx-sender)
      (file (map-get? files file-id))
    )
    (match file
      f
      (begin
        (asserts! (is-eq (get owner f) caller) (err ERR-NOT-OWNER))
        (try! (validate-hash new-hash))
        (try! (validate-metadata new-metadata))
        (map-set files file-id {hash: new-hash, metadata: new-metadata, stored-at: block-height, owner: caller})
        (print { event: "file-updated", id: file-id })
        (ok true)
      )
      (err ERR-FILE-NOT-FOUND)
    )
  )
)

(define-public (delete-file (file-id uint))
  (let
    (
      (caller tx-sender)
      (file (map-get? files file-id))
      (current-files (default-to (list ) (map-get? file-ids-by-owner caller)))
    )
    (match file
      f
      (begin
        (asserts! (is-eq (get owner f) caller) (err ERR-NOT-OWNER))
        (map-delete files file-id)
        (map-set file-ids-by-owner caller (filter (lambda (id uint) (not (is-eq id file-id))) current-files))
        (print { event: "file-deleted", id: file-id })
        (ok true)
      )
      (err ERR-FILE-NOT-FOUND)
    )
  )
)

(define-public (transfer-ownership (new-owner principal))
  (begin
    (asserts! (is-eq tx-sender (var-get owner)) (err ERR-UNAUTHORIZED))
    (asserts! (not (is-eq new-owner tx-sender)) (err ERR-INVALID-OWNER))
    (var-set owner new-owner)
    (ok true)
  )
)

(define-trait vault-trait
  (
    (store-file ((buff 32) (string-ascii 256)) (response uint uint))
    (get-file (uint) (response {hash: (buff 32), metadata: (string-ascii 256), stored-at: uint, owner: principal} uint))
  )
)