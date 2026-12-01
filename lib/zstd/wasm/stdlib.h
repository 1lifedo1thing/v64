#pragma once
#include <stddef.h>

void *malloc(size_t size) __asm__("v86_malloc");
void *calloc(size_t count, size_t size) __asm__("v86_calloc");
void free(void *ptr) __asm__("v86_free");
