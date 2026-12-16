#include "runtime.h"

#define tsc_array_push_string(arr, ...) do { Array_string *_a_ = (arr); String _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (String*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(String)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

String mk_string(String s) {
    return tsc_string_concat(s, STR_LIT("!"));
}

void probe(void) {
    Array_string a = {.data = NULL, .length = 0, .capacity = 0};
    String _arg_0 = mk_string(STR_LIT("a"));
    tsc_array_push_string(&a, mk_string(STR_LIT("a")));
    tsc_string_release(_arg_0);
    tsc_array_push_string(&a, mk_string(STR_LIT("b")));
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_out_string(a.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_string(&a);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
