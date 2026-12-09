#include "runtime.h"

typedef struct { String tag; } Inner;
typedef struct { Inner *data; size_t length; size_t capacity; } Array_Inner;
typedef struct { Array_Inner *data; size_t length; size_t capacity; } Array_Array_Inner;

#define tsc_array_free_Inner(arr) do { Array_Inner *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Inner_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Inner(arr, ...) do { Array_Inner *_a_ = (arr); Inner _v_ = (__VA_ARGS__); tsc_string_retain(_v_.tag); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Inner*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Inner)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)
static void Inner_free(Inner *);
static inline void tsc_array_free_Array_Inner(Array_Array_Inner *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_Inner(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }

static Inner Inner_new(String t) {
    Inner self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

void take_Array_Inner(Array_Inner a) {
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
}

void _tsc_main(void) {
    Inner _lit_1[] = {Inner_new(STR_LIT("bolt"))};
    Inner *_d_2 = (Inner*)_tsc_arr_data_alloc(1 * sizeof(Inner));
    memcpy(_d_2, _lit_1, 1 * sizeof(Inner));
    Array_Inner _arrlit_3 = {.data = _d_2, .length = 1, .capacity = 1};
    Array_Inner _lit_4[] = {_arrlit_3};
    Array_Inner *_d_5 = (Array_Inner*)_tsc_arr_data_alloc(1 * sizeof(Array_Inner));
    memcpy(_d_5, _lit_4, 1 * sizeof(Array_Inner));
    Array_Array_Inner arr2 = {.data = _d_5, .length = 1, .capacity = 1};
    take_Array_Inner(arr2.data[0]);
    tsc_array_free_Array_Inner(&arr2);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
