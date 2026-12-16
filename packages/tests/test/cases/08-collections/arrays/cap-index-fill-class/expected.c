#include "runtime.h"

typedef struct { String v; } P;
typedef struct { P *data; size_t length; size_t capacity; } Array_P;

#define tsc_array_free_P(arr) do { Array_P *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) P_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_P(arr, ...) do { Array_P *_a_ = (arr); P _v_ = (__VA_ARGS__); tsc_string_retain(_v_.v); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (P*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(P)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)
#define tsc_array_create_P(cap) ({ size_t _c_ = (size_t)(cap); P *_d_ = (P*)_tsc_arr_data_alloc(_c_ * sizeof(P)); (Array_P){ .data = _d_, .length = 0, .capacity = _c_ }; })
#define tsc_array_set_checked_P(arr, idx, val) do { \
    Array_P *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\n", _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \
    P _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { P_free(&_a_->data[_i_]); } \
    _a_->data[_i_] = _v_; \
    if ((size_t)_i_ == _a_->length) _a_->length++; \
} while(0)

static P P_new(String s) {
    P self = {0};
    { String _tsc_tmp = s; tsc_string_retain(_tsc_tmp); tsc_string_release(self.v); self.v = _tsc_tmp; }
    return self;
}

P mkP_string(String s) {
    String _arg_0 = tsc_string_concat(s, STR_LIT("!"));
    P _ret_1 = P_new(_arg_0);
    tsc_string_release(_arg_0);
    return _ret_1;
}

static void P_free(P *self) {
    if (!self) return;
    tsc_string_release(self->v);
}

void probe(void) {
    Array_P arr = tsc_array_create_P(2);
    { P _tsc_tmp = mkP_string(STR_LIT("a")); tsc_array_set_checked_P(&arr, 0, _tsc_tmp); }
    { P _tsc_tmp = mkP_string(STR_LIT("b")); tsc_array_set_checked_P(&arr, 1, _tsc_tmp); }
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    tsc_out_string(arr.data[0].v);
    tsc_out_ch('\n');
    tsc_out_string(arr.data[1].v);
    tsc_out_ch('\n');
    tsc_array_free_P(&arr);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
