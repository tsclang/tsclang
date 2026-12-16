#include "runtime.h"

typedef struct { Array_string names; } Box;

#define tsc_array_create_string(cap) ({ size_t _c_ = (size_t)(cap); String *_d_ = (String*)_tsc_arr_data_alloc(_c_ * sizeof(String)); (Array_string){ .data = _d_, .length = 0, .capacity = _c_ }; })
#define tsc_array_set_checked_string(arr, idx, val) do { \
    Array_string *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\n", _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \
    String _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { tsc_string_release(_a_->data[_i_]); } \
    _a_->data[_i_] = _v_; \
    if ((size_t)_i_ == _a_->length) _a_->length++; \
} while(0)

static Box Box_new(void) {
    Box self = {0};
    tsc_array_free_string(&self.names);
    self.names = tsc_array_create_string(4);
    return self;
}

String mk_string(String s) {
    return tsc_string_concat(s, STR_LIT("!"));
}

static void Box_free(Box *self) {
    if (!self) return;
    tsc_array_free_string(&self->names);
}

void probe(void) {
    Box b = Box_new();
    { String _tsc_tmp = mk_string(STR_LIT("a")); tsc_array_set_checked_string(&b.names, 0, _tsc_tmp); }
    { String _tsc_tmp = mk_string(STR_LIT("b")); tsc_array_set_checked_string(&b.names, 1, _tsc_tmp); }
    tsc_out_u64((uint64_t)b.names.length);
    tsc_out_ch('\n');
    tsc_out_string(b.names.data[0]);
    tsc_out_ch('\n');
    Box_free(&b);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
