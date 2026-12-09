#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { Array_i32 items; } Box;

static void Box_fill(Box *self, Array_i32 a) {
    tsc_array_free_i32(&self->items);
    int32_t *_d_0 = (int32_t *)_tsc_arr_data_alloc(a.length * sizeof(int32_t));
    memcpy(_d_0, a.data, a.length * sizeof(int32_t));
    self->items = (Array_i32){.data = _d_0, .length = a.length, .capacity = a.length};
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_array_free_i32(&a);
}

static void Box_free(Box *self) {
    if (!self) return;
    tsc_array_free_i32(&self->items);
}

void _tsc_main(void) {
    Box o = {0};
    int32_t _lit_1[] = {1, 2, 3};
    int32_t *_d_2 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_2, _lit_1, 3 * sizeof(int32_t));
    Array_i32 src = {.data = _d_2, .length = 3, .capacity = 3};
    Box_fill(&o, src);
    src = (Array_i32){0};
    tsc_out_i32(o.items.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&src);
    Box_free(&o);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
