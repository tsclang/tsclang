#include "runtime.h"

#define tsc_array_push_string(arr, ...) do { Array_string *_a_ = (arr); String _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (String*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(String)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Array_string tags = {.data = NULL, .length = 0, .capacity = 0};

void add_string(String s) {
    tsc_array_push_string(&tags, tsc_string_concat(STR_LIT("tag: "), s));
}

void _tsc_main(void) {
    add_string(STR_LIT("x"));
    tsc_out_string(tags.data[0]);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
