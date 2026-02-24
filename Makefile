REGISTRY := us-harbor.aiaipool.com/devops
IMAGE_NAME := http-sd-srv
TAG := v2.0

.PHONY: all build push deploy

all: build-push

build:
	CGO_ENABLED=1 go build -o http-sd-srv ./cmd/http-sd-srv

build-push:
	docker buildx build --platform linux/amd64 -t $(REGISTRY)/$(IMAGE_NAME):$(TAG) . --push

deploy:
	kubectl apply -f deployment.yml
