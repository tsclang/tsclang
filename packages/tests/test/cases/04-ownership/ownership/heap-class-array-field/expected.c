#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { Array_i32 items; } Bag;

static Bag Bag_new(void) {
    Bag self = {0};
    tsc_array_free_i32(&self.items);
    int32_t _lit_0[] = {7, 8, 9};
    int32_t *_d_1 = (int32_t *)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    self.items = (Array_i32){.data = _d_1, .length = 3, .capacity = 3};
    return self;
}

static void Bag_free(Bag *self) {
    if (!self) return;
    tsc_array_free_i32(&self->items);
}

void probe(void) {
    Bag *_heap_2 = (Bag *)tsc_malloc(sizeof(Bag));
    *_heap_2 = Bag_new();
    Bag *b = _heap_2;
    tsc_out_i32(b->items.data[1]);
    tsc_out_ch('\n');
    if (b != NULL) { Bag_free(b); tsc_free(b); }
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_array_buffers());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_array_buffers());
    return 0;
}
