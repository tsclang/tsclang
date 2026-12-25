#include "runtime.h"

typedef struct { String tag; } Inner;
typedef struct { Inner *data; size_t length; size_t capacity; } Array_Inner;
typedef struct { Array_Inner *data; size_t length; size_t capacity; } Array_Array_Inner;

#define tsc_array_free_Inner(arr) do { Array_Inner *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Inner_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Inner(arr, ...) do { Array_Inner *_a_ = (arr); Inner _v_ = (__VA_ARGS__); tsc_string_retain(_v_.tag); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Inner*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Inner)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)
static void Inner_free(Inner *);
static inline void tsc_array_free_Array_Inner(Array_Array_Inner *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_Inner(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }
#define tsc_array_push_Array_Inner(arr, ...) do { Array_Array_Inner *_a_ = (arr); Array_Inner _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Array_Inner*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Array_Inner)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Inner Inner_new(String t) {
    Inner self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

void _tsc_main(void) {
    Inner _lit_0[] = {Inner_new(STR_LIT("y"))};
    Inner *_d_1 = (Inner*)_tsc_arr_data_alloc(1 * sizeof(Inner));
    memcpy(_d_1, _lit_0, 1 * sizeof(Inner));
    Array_Inner local = {.data = _d_1, .length = 1, .capacity = 1};
    Array_Array_Inner dst = {.data = NULL, .length = 0, .capacity = 0};
    tsc_array_push_Array_Inner(&dst, local);
    local = (Array_Inner){0};
    tsc_out_u64((uint64_t)dst.length);
    tsc_out_ch('\n');
    tsc_out_string(dst.data[0].data[0].tag);
    tsc_out_ch('\n');
    tsc_array_free_Array_Inner(&dst);
    tsc_array_free_Inner(&local);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
