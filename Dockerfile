# Build Stage
FROM golang:1.26-alpine AS builder

WORKDIR /app

# Copy Go module files
COPY go.mod go.sum ./
RUN go mod download

# Copy source code
COPY . .

# Build the application
# CGO_ENABLED=1 is required for go-sqlite3 if not using a pure go driver, 
# but gorm.io/driver/sqlite uses mattn/go-sqlite3 which requires CGO.
# For alpine, we need build-base.
RUN apk add --no-cache build-base
RUN CGO_ENABLED=1 GOOS=linux go build -o http-sd-srv ./cmd/http-sd-srv

# Final Stage
FROM alpine:latest

WORKDIR /app

# Install runtime dependencies for sqlite (if dynamic linking)
RUN apk add --no-cache ca-certificates sqlite-libs

# Copy binary from builder
COPY --from=builder /app/http-sd-srv .

# Copy static assets
COPY --from=builder /app/static ./static

# Create data directory
RUN mkdir -p data

ENV GIN_MODE=release
ENV PORT=8000

EXPOSE 8000

CMD ["./http-sd-srv"]
