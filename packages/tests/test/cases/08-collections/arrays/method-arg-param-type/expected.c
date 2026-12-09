#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { Array_i32 items; Array_u8 tags; } B;

static void B_fill(B *self, Array_i32 a) {
    tsc_array_free_i32(&self->items);
    int32_t *_d_0 = (int32_t *)_tsc_arr_data_alloc(a.length * sizeof(int32_t));
    memcpy(_d_0, a.data, a.length * sizeof(int32_t));
    self->items = (Array_i32){.data = _d_0, .length = a.length, .capacity = a.length};
    tsc_array_free_i32(&a);
}

static void B_fillAt(B *self, int32_t n, Array_u8 t) {
    tsc_array_free_u8(&self->tags);
    uint8_t *_d_1 = (uint8_t *)_tsc_arr_data_alloc(t.length * sizeof(uint8_t));
    memcpy(_d_1, t.data, t.length * sizeof(uint8_t));
    self->tags = (Array_u8){.data = _d_1, .length = t.length, .capacity = t.length};
    tsc_array_free_u8(&t);
}

static void B_free(B *self) {
    if (!self) return;
    tsc_array_free_i32(&self->items);
    tsc_array_free_u8(&self->tags);
}

void _tsc_main(void) {
    B o = {0};
    int32_t _lit_3[] = {1, 2, 3};
    int32_t *_d_4 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_4, _lit_3, 3 * sizeof(int32_t));
    Array_i32 _arrlit_5 = {.data = _d_4, .length = 3, .capacity = 3};
    B_fill(&o, _arrlit_5);
    uint8_t _lit_7[] = {4, 5};
    uint8_t *_d_8 = (uint8_t*)_tsc_arr_data_alloc(2 * sizeof(uint8_t));
    memcpy(_d_8, _lit_7, 2 * sizeof(uint8_t));
    Array_u8 _arrlit_9 = {.data = _d_8, .length = 2, .capacity = 2};
    B_fillAt(&o, 7, _arrlit_9);
    B_free(&o);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
