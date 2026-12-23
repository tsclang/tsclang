#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Sprite;
typedef struct { Sprite *data; size_t length; size_t capacity; } Array_Sprite;

static Sprite sprites_data[64];
static Array_Sprite sprites = {
    .data = sprites_data, .length = 0, .capacity = 64
};

int main(void) {
    TSC_INIT();
    return 0;
}
