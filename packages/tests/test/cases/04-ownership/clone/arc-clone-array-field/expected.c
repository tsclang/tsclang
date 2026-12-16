#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { int32_t _refcount; int32_t _weakcount; Array_i32 items; } Bag;

#define tsc_array_set_checked_i32(arr, idx, val) do { \
    Array_i32 *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\n", _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \
    int32_t _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { } \
    _a_->data[_i_] = _v_; \
    if ((size_t)_i_ == _a_->length) _a_->length++; \
} while(0)

static void Bag_free(Bag *self) {
    if (!self) return;
    tsc_array_free_i32(&self->items);
}

static Bag *Bag_clone(const Bag *self) {
    Bag *_r = (Bag *)tsc_arc_alloc(sizeof(Bag));
    *_r = *self;
    _r->_refcount = 1;
    _r->_weakcount = 0;
    _r->items = tsc_array_slice_i32(self->items, 0, (int32_t)self->items.length);
    return _r;
}

int main(void) {
    TSC_INIT();
    Bag *a = tsc_arc_alloc(sizeof(Bag));
    tsc_array_free_i32(&a->items);
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t *)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    a->items = (Array_i32){.data = _d_1, .length = 3, .capacity = 3};
    Bag *b = Bag_clone(a);
    { int32_t _tsc_tmp = 99; tsc_array_set_checked_i32(&b->items, 0, _tsc_tmp); }
    tsc_out_i32(a->items.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(b->items.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(b->items.data[2]);
    tsc_out_ch('\n');
    Bag_free(b); tsc_arc_release(b);
    Bag_free(a); tsc_arc_release(a);
    return 0;
}
