#include "runtime.h"
#include <stdlib.h>

typedef struct Item Item;
typedef struct { Item * *data; size_t length; size_t capacity; } Array_Item;
typedef struct { Array_Item kids; String tag; } Box;
struct Item { String name; };

#define tsc_array_free_Item(arr) do { Array_Item *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { if (_a_->data[_i_]) { Item_free(_a_->data[_i_]); tsc_free(_a_->data[_i_]); } } if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Item(arr, ...) do { Array_Item *_a_ = (arr); Item * _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Item **)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Item *)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static void Box_free(Box *self) {
    if (!self) return;
    tsc_string_release(self->tag);
    tsc_array_free_Item(&self->kids);
}

void _tsc_main(void) {
    Box b = {0};
    { String _tsc_tmp = STR_LIT("b"); tsc_string_release(b.tag); b.tag = _tsc_tmp; }
    Item *_heap_0 = (Item *)tsc_malloc(sizeof(Item));
    *_heap_0 = (Item){0};
    Item *it = _heap_0;
    { String _tsc_tmp = STR_LIT("i"); tsc_string_release(it->name); it->name = _tsc_tmp; }
    tsc_array_push_Item(&b.kids, it);
    it = NULL;
    tsc_out_string(b.kids.data[0]->name);
    tsc_out_ch('\n');
    Box_free(&b);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
