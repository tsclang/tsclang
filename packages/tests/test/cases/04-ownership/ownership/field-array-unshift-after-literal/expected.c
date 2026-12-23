#include "runtime.h"

typedef struct { String tag; } Inner;
typedef struct { Inner *data; size_t length; size_t capacity; } Array_Inner;
typedef struct { Array_Inner arr; } Box;

#define tsc_array_free_Inner(arr) do { Array_Inner *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Inner_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Inner(arr, ...) do { Array_Inner *_a_ = (arr); Inner _v_ = (__VA_ARGS__); tsc_string_retain(_v_.tag); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Inner*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Inner)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Inner Inner_new(String t) {
    Inner self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

static Box Box_new(void) {
    Box self = {0};
    tsc_array_free_Inner(&self.arr);
    Inner _lit_0[] = {Inner_new(STR_LIT("x"))};
    Inner *_d_1 = (Inner *)_tsc_arr_data_alloc(1 * sizeof(Inner));
    memcpy(_d_1, _lit_0, 1 * sizeof(Inner));
    self.arr = (Array_Inner){.data = _d_1, .length = 1, .capacity = 1};
    return self;
}

static void Box_free(Box *self) {
    if (!self) return;
    tsc_array_free_Inner(&self->arr);
}

#ifndef tsc_array_unshift_Inner
#define tsc_array_unshift_Inner(arr, val) do { \
    Array_Inner *_a_ = (arr); Inner _v_ = (val); \
    if (_a_->length >= _a_->capacity) { \
        size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; \
        _a_->data = (Inner*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Inner)); _a_->capacity = _nc_; \
    } \
    memmove(_a_->data + 1, _a_->data, _a_->length * sizeof(Inner)); \
    _a_->data[0] = _v_; _a_->length++; \
} while(0)
#endif

void _tsc_main(void) {
    Box o = Box_new();
    tsc_array_unshift_Inner(&o.arr, Inner_new(STR_LIT("z")));
    tsc_out_u64((uint64_t)o.arr.length);
    tsc_out_ch('\n');
    tsc_out_string(o.arr.data[0].tag);
    tsc_out_ch('\n');
    Box_free(&o);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
